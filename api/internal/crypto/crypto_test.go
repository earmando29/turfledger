package crypto

import (
	"bytes"
	"strings"
	"testing"
	"time"

	"github.com/pquerna/otp/totp"
)

func TestPasswordHashAndVerify(t *testing.T) {
	hash, err := HashPassword("LawnCare2026!")
	if err != nil {
		t.Fatalf("HashPassword failed: %v", err)
	}
	if !strings.HasPrefix(hash, "$argon2id$v=19$") {
		t.Fatalf("unexpected hash prefix: %s", hash)
	}

	ok, err := VerifyPassword("LawnCare2026!", hash)
	if err != nil || !ok {
		t.Fatalf("expected password verification to succeed, got ok=%v err=%v", ok, err)
	}

	ok, err = VerifyPassword("WrongPassword!", hash)
	if err != nil {
		t.Fatalf("unexpected error verifying wrong password: %v", err)
	}
	if ok {
		t.Fatal("expected wrong password to fail verification")
	}
}

func TestPasswordTooShort(t *testing.T) {
	if _, err := HashPassword("short"); err == nil {
		t.Fatal("expected error for short password")
	}
}

func TestOpaqueTokenAndHash(t *testing.T) {
	raw, hash, err := GenerateOpaqueToken()
	if err != nil {
		t.Fatalf("GenerateOpaqueToken failed: %v", err)
	}
	if len(raw) < 32 {
		t.Fatalf("token too short: %d", len(raw))
	}
	if !bytes.Equal(hash, HashToken(raw)) {
		t.Fatal("HashToken mismatch")
	}
}

func TestAESGCMRoundTrip(t *testing.T) {
	key := make([]byte, 32)
	for i := range key {
		key[i] = byte(i + 1)
	}
	secret := []byte("JBSWY3DPEHPK3PXP")
	enc, err := EncryptAESGCM(key, secret)
	if err != nil {
		t.Fatalf("EncryptAESGCM failed: %v", err)
	}
	dec, err := DecryptAESGCM(key, enc)
	if err != nil {
		t.Fatalf("DecryptAESGCM failed: %v", err)
	}
	if !bytes.Equal(secret, dec) {
		t.Fatalf("decrypted mismatch: got %q want %q", dec, secret)
	}
}

func TestTOTPAndRecoveryCodes(t *testing.T) {
	secret, url, err := GenerateTOTP("TurfLedger", "owner@peanutdevs.com")
	if err != nil {
		t.Fatalf("GenerateTOTP failed: %v", err)
	}
	if !strings.Contains(url, "otpauth://totp/") {
		t.Fatalf("unexpected otpauth url: %s", url)
	}
	code, err := totp.GenerateCode(secret, time.Now())
	if err != nil {
		t.Fatalf("generate totp code: %v", err)
	}
	if !ValidateTOTP(code, secret) {
		t.Fatal("expected valid TOTP code to pass")
	}
	if ValidateTOTP("000000", secret) {
		// Edge case: extremely rare 1-in-1,000,000 collision; only fail if code != 000000.
		if code != "000000" {
			t.Fatal("expected bogus TOTP code to fail")
		}
	}

	plain, hashes, err := GenerateRecoveryCodes(8)
	if err != nil {
		t.Fatalf("GenerateRecoveryCodes failed: %v", err)
	}
	if len(plain) != 8 || len(hashes) != 8 {
		t.Fatalf("unexpected counts: %d / %d", len(plain), len(hashes))
	}
	// Forgiving normalization: lowercase without hyphen should match stored hash.
	noHyphen := strings.ToLower(strings.ReplaceAll(plain[0], "-", ""))
	if !bytes.Equal(hashes[0], HashRecoveryCode(noHyphen)) {
		t.Fatal("expected normalized recovery code hash to match")
	}
}
