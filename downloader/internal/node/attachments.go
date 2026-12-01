package node

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const attachmentsFile = "attachments.json"

// Attachment sources (ADR 0007, Contract 2).
const (
	SourceManual = "manual"
	SourceCloud  = "cloud"
	SourceLegacy = "legacy"
)

// Attachment binds this node to one downloader of one instance.
type Attachment struct {
	InstanceURL  string    `json:"instanceUrl"`
	DownloaderID string    `json:"downloaderId"`
	SessionURL   string    `json:"sessionUrl"`
	JoinedAt     time.Time `json:"joinedAt"`
	Source       string    `json:"source"`
	AttachmentID string    `json:"attachmentId,omitempty"`
}

// Attachments is the node's attachments.json in its state directory.
type Attachments struct {
	path string
	mu   sync.Mutex
}

// OpenAttachments uses stateDir/attachments.json; the file need not exist yet.
func OpenAttachments(stateDir string) *Attachments {
	return &Attachments{path: filepath.Join(stateDir, attachmentsFile)}
}

// List reads the saved attachments.
func (a *Attachments) List() ([]Attachment, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.read()
}

// ForInstance returns the attachment for an instance, if there is one.
func (a *Attachments) ForInstance(instanceURL string) (Attachment, bool, error) {
	items, err := a.List()
	if err != nil {
		return Attachment{}, false, err
	}
	for _, item := range items {
		if sameInstance(item.InstanceURL, instanceURL) {
			return item, true, nil
		}
	}
	return Attachment{}, false, nil
}

// Save adds the attachment, replacing the one for the same instance: a node
// holds one downloader per instance.
func (a *Attachments) Save(attachment Attachment) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	items, err := a.read()
	if err != nil {
		return err
	}
	kept := items[:0]
	for _, item := range items {
		if !sameInstance(item.InstanceURL, attachment.InstanceURL) {
			kept = append(kept, item)
		}
	}
	return a.write(append(kept, attachment))
}

// Remove forgets the attachment of a downloader.
func (a *Attachments) Remove(downloaderID string) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	items, err := a.read()
	if err != nil {
		return err
	}
	kept := items[:0]
	for _, item := range items {
		if item.DownloaderID != downloaderID {
			kept = append(kept, item)
		}
	}
	return a.write(kept)
}

// Drop forgets the attachment if attachments.json still holds it as given: an
// attachment saved since for the same instance, by a new join, is kept.
func (a *Attachments) Drop(attachment Attachment) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	items, err := a.read()
	if err != nil {
		return err
	}
	kept := items[:0]
	for _, item := range items {
		if sameInstance(item.InstanceURL, attachment.InstanceURL) &&
			item.DownloaderID == attachment.DownloaderID &&
			item.SessionURL == attachment.SessionURL {
			continue
		}
		kept = append(kept, item)
	}
	return a.write(kept)
}

func (a *Attachments) read() ([]Attachment, error) {
	data, err := os.ReadFile(a.path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("read attachments: %w", err)
	}
	var items []Attachment
	if err := json.Unmarshal(data, &items); err != nil {
		return nil, fmt.Errorf("parse %s: %w", a.path, err)
	}
	return items, nil
}

// write replaces the file atomically, so a reader never sees half of it.
func (a *Attachments) write(items []Attachment) error {
	if items == nil {
		items = []Attachment{}
	}
	data, err := json.MarshalIndent(items, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(a.path), 0o700); err != nil {
		return fmt.Errorf("create state directory: %w", err)
	}
	tmp, err := os.CreateTemp(filepath.Dir(a.path), attachmentsFile+".*")
	if err != nil {
		return fmt.Errorf("save attachments: %w", err)
	}
	defer os.Remove(tmp.Name())
	if _, err := tmp.Write(append(data, '\n')); err != nil {
		tmp.Close()
		return fmt.Errorf("save attachments: %w", err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("save attachments: %w", err)
	}
	if err := os.Rename(tmp.Name(), a.path); err != nil {
		return fmt.Errorf("save attachments: %w", err)
	}
	return nil
}

func sameInstance(a, b string) bool {
	return strings.TrimRight(strings.ToLower(a), "/") == strings.TrimRight(strings.ToLower(b), "/")
}
