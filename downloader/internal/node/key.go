// Package node holds a download node's identity and its attachments to
// Airkino instances (ADR 0007): an Ed25519 key kept in the state directory,
// the DPoP proofs it signs, and the join that binds it to a downloader.
package node

import (
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/pem"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
)

const keyFile = "node.key"

// PublicJWK is an Ed25519 public key as a JWK.
type PublicJWK struct {
	Kty string `json:"kty"`
	Crv string `json:"crv"`
	X   string `json:"x"`
}

// Key is the node's identity.
type Key struct {
	private ed25519.PrivateKey
}

// LoadOrCreateKey reads the node key from stateDir/node.key (PKCS#8 PEM), and
// generates and saves one on first start.
func LoadOrCreateKey(stateDir string) (*Key, error) {
	path := filepath.Join(stateDir, keyFile)
	data, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return createKey(stateDir, path)
	}
	if err != nil {
		return nil, fmt.Errorf("read node key: %w", err)
	}
	block, _ := pem.Decode(data)
	if block == nil || block.Type != "PRIVATE KEY" {
		return nil, fmt.Errorf("node key %s is not a PKCS#8 PEM private key", path)
	}
	parsed, err := x509.ParsePKCS8PrivateKey(block.Bytes)
	if err != nil {
		return nil, fmt.Errorf("parse node key: %w", err)
	}
	private, ok := parsed.(ed25519.PrivateKey)
	if !ok {
		return nil, fmt.Errorf("node key %s is not an Ed25519 key", path)
	}
	return &Key{private: private}, nil
}

func createKey(stateDir, path string) (*Key, error) {
	_, private, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		return nil, fmt.Errorf("generate node key: %w", err)
	}
	der, err := x509.MarshalPKCS8PrivateKey(private)
	if err != nil {
		return nil, fmt.Errorf("encode node key: %w", err)
	}
	if err := os.MkdirAll(stateDir, 0o700); err != nil {
		return nil, fmt.Errorf("create state directory: %w", err)
	}
	// O_EXCL: two processes starting at once keep one key between them.
	file, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if errors.Is(err, fs.ErrExist) {
		return LoadOrCreateKey(stateDir)
	}
	if err != nil {
		return nil, fmt.Errorf("save node key: %w", err)
	}
	defer file.Close()
	if err := pem.Encode(file, &pem.Block{Type: "PRIVATE KEY", Bytes: der}); err != nil {
		return nil, fmt.Errorf("save node key: %w", err)
	}
	return &Key{private: private}, nil
}

// PublicJWK returns the node's public key as a JWK.
func (k *Key) PublicJWK() PublicJWK {
	public := k.private.Public().(ed25519.PublicKey)
	return PublicJWK{Kty: "OKP", Crv: "Ed25519", X: base64.RawURLEncoding.EncodeToString(public)}
}

// Thumbprint is the RFC 7638 thumbprint of the public key, the node's id.
func (k *Key) Thumbprint() string {
	jwk := k.PublicJWK()
	// RFC 7638 §3.2: the required members in lexicographic order, no whitespace.
	canonical := `{"crv":"` + jwk.Crv + `","kty":"` + jwk.Kty + `","x":"` + jwk.X + `"}`
	sum := sha256.Sum256([]byte(canonical))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}
