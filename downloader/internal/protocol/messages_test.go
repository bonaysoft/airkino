package protocol

import (
	"encoding/json"
	"testing"
)

func TestResolveUploadBaseURL(t *testing.T) {
	got, err := ResolveUploadBaseURL(TaskAssign{
		DownloadID:    "dl-1",
		UploadBaseURL: "https://airkino.test/api/downloads/dl-1/uploads/",
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if got != "https://airkino.test/api/downloads/dl-1/uploads" {
		t.Fatalf("got %q", got)
	}
	if _, err := ResolveUploadBaseURL(TaskAssign{DownloadID: "dl-2"}); err == nil {
		t.Fatal("expected a task without uploadBaseUrl to be rejected")
	}
}

func TestUploadSessionInstantUploadDetection(t *testing.T) {
	if !(UploadSession{Status: UploadStatusCompleted}).IsInstantUpload() {
		t.Fatal("expected completed session to count as instant upload")
	}
	if !(UploadSession{InstantUpload: true}).IsInstantUpload() {
		t.Fatal("expected instantUpload=true to count as instant upload")
	}
	if !(UploadSession{Skipped: true}).IsInstantUpload() {
		t.Fatal("expected skipped=true to count as instant upload")
	}
	if (UploadSession{Status: UploadStatusOpen}).IsInstantUpload() {
		t.Fatal("expected open session not to count as instant upload")
	}
}

func TestTaskAssignStrictJSONRoundTrip(t *testing.T) {
	raw := []byte(`{
		"type":"task.assign",
		"downloadId":"11111111-1111-7111-8111-111111111111",
		"storageId":"22222222-2222-7222-8222-222222222222",
		"uploadToken":"airkino_upl_abc",
		"manifestUrl":"https://airkino.test/api/downloads/11111111-1111-7111-8111-111111111111/manifest",
		"uploadBaseUrl":"https://airkino.test/api/downloads/11111111-1111-7111-8111-111111111111/uploads",
		"resource":{
			"sourceType":"magnet",
			"uri":"magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567",
			"title":"Fight Club (1999)"
		},
		"issuedAt":1700000000000
	}`)
	msgType, err := DecodeEnvelope(raw)
	if err != nil || msgType != TypeTaskAssign {
		t.Fatalf("DecodeEnvelope = (%q, %v)", msgType, err)
	}
	var assign TaskAssign
	if err := json.Unmarshal(raw, &assign); err != nil {
		t.Fatalf("unmarshal TaskAssign: %v", err)
	}
	if assign.ManifestURL != "https://airkino.test/api/downloads/11111111-1111-7111-8111-111111111111/manifest" ||
		assign.Resource.Title != "Fight Club (1999)" {
		t.Fatalf("unexpected task.assign: %+v", assign)
	}
}
