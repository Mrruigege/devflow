package jwtpkg

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"
)

type Claims struct {
	Role string `json:"role"`
	jwt.RegisteredClaims
}

type Service struct {
	secret     []byte
	expiration time.Duration
	rdb        *redis.Client
	memMu      sync.RWMutex
	memBlock   map[string]time.Time
}

func New(secret string, expirationSeconds int64, rdb *redis.Client) *Service {
	if expirationSeconds <= 0 {
		expirationSeconds = 86400
	}
	return &Service{
		secret:     []byte(secret),
		expiration: time.Duration(expirationSeconds) * time.Second,
		rdb:        rdb,
		memBlock:   make(map[string]time.Time),
	}
}

func (s *Service) Generate(username, role string) (string, error) {
	now := time.Now()
	claims := Claims{
		Role: role,
		RegisteredClaims: jwt.RegisteredClaims{
			ID:        uuid.NewString(),
			Subject:   username,
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(s.expiration)),
		},
	}
	method := jwt.SigningMethodHS256
	if len(s.secret) >= 48 {
		method = jwt.SigningMethodHS384
	}
	tok := jwt.NewWithClaims(method, claims)
	return tok.SignedString(s.secret)
}

func (s *Service) Parse(tokenStr string) (*Claims, error) {
	tok, err := jwt.ParseWithClaims(tokenStr, &Claims{}, func(t *jwt.Token) (any, error) {
		if _, ok := t.Method.(*jwt.SigningMethodHMAC); !ok {
			return nil, fmt.Errorf("unexpected signing method: %v", t.Header["alg"])
		}
		return s.secret, nil
	})
	if err != nil {
		return nil, err
	}
	claims, ok := tok.Claims.(*Claims)
	if !ok || !tok.Valid {
		return nil, errors.New("invalid token")
	}
	return claims, nil
}

func (s *Service) Blacklist(ctx context.Context, jti string, exp time.Time) {
	if jti == "" {
		return
	}
	ttl := time.Until(exp)
	if ttl <= 0 {
		return
	}
	if s.rdb != nil {
		if err := s.rdb.Set(ctx, "devflow:jwt:blacklist:"+jti, "1", ttl).Err(); err == nil {
			return
		}
	}
	s.memMu.Lock()
	s.memBlock[jti] = exp
	s.memMu.Unlock()
}

func (s *Service) IsBlacklisted(ctx context.Context, jti string) bool {
	if jti == "" {
		return false
	}
	if s.rdb != nil {
		if val, err := s.rdb.Exists(ctx, "devflow:jwt:blacklist:"+jti).Result(); err == nil {
			return val > 0
		}
	}
	s.memMu.RLock()
	exp, ok := s.memBlock[jti]
	s.memMu.RUnlock()
	return ok && time.Now().Before(exp)
}
