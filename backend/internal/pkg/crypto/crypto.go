package crypto

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"io"
	"strings"
)

const (
	prefix   = "ENC:"
	ivLength = 12
)

// Service provides AES-256-GCM encryption byte-for-byte compatible with Java SecretCryptoService.
type Service struct {
	gcm cipher.AEAD
}

func New(secretKey string) (*Service, error) {
	sum := sha256.Sum256([]byte(secretKey))
	block, err := aes.NewCipher(sum[:])
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	return &Service{gcm: gcm}, nil
}

func (s *Service) Encrypt(plaintext string) (string, error) {
	if plaintext == "" || strings.HasPrefix(plaintext, prefix) {
		return plaintext, nil
	}
	iv := make([]byte, ivLength)
	if _, err := io.ReadFull(rand.Reader, iv); err != nil {
		return "", err
	}
	// Seal appends ciphertext+tag directly after iv, matching Java's [iv || encrypted+tag].
	combined := s.gcm.Seal(iv, iv, []byte(plaintext), nil)
	return prefix + base64.StdEncoding.EncodeToString(combined), nil
}

func (s *Service) Decrypt(ciphertext string) (string, error) {
	if ciphertext == "" || !strings.HasPrefix(ciphertext, prefix) {
		return ciphertext, nil
	}
	combined, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(ciphertext, prefix))
	if err != nil {
		return "", err
	}
	if len(combined) < ivLength+s.gcm.Overhead() {
		return "", errors.New("invalid ciphertext length")
	}
	iv := combined[:ivLength]
	enc := combined[ivLength:]
	plain, err := s.gcm.Open(nil, iv, enc, nil)
	if err != nil {
		return "", err
	}
	return string(plain), nil
}

func (s *Service) Mask(secret string) string {
	if secret == "" {
		return ""
	}
	plain, err := s.Decrypt(secret)
	if err != nil {
		plain = secret
	}
	if len(plain) <= 6 {
		return "******"
	}
	return plain[:3] + "****" + plain[len(plain)-3:]
}
