package middleware

import (
	"net/http"
	"strings"

	jwtpkg "github.com/Mrruigege/devflow/backend/internal/pkg/jwt"
	"github.com/Mrruigege/devflow/backend/internal/pkg/response"
	"github.com/gin-gonic/gin"
)

const (
	CtxUsername = "username"
	CtxRole     = "role"
	CtxJTI      = "jti"
)

func CORS(allowedOrigins []string) gin.HandlerFunc {
	allowAll := false
	allowed := make(map[string]struct{}, len(allowedOrigins))
	for _, o := range allowedOrigins {
		t := strings.TrimSpace(o)
		if t == "*" {
			allowAll = true
		} else if t != "" {
			allowed[t] = struct{}{}
		}
	}
	return func(c *gin.Context) {
		origin := c.GetHeader("Origin")
		if origin != "" {
			if allowAll {
				c.Header("Access-Control-Allow-Origin", origin)
			} else if _, ok := allowed[origin]; ok {
				c.Header("Access-Control-Allow-Origin", origin)
			}
			c.Header("Access-Control-Allow-Credentials", "true")
			c.Header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, PATCH, OPTIONS")
			c.Header("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Requested-With, X-Autopilot-Secret, Mcp-Session-Id")
		}
		if c.Request.Method == http.MethodOptions {
			c.AbortWithStatus(http.StatusNoContent)
			return
		}
		c.Next()
	}
}

func JWTAuth(jwtSvc *jwtpkg.Service) gin.HandlerFunc {
	return func(c *gin.Context) {
		authHeader := c.GetHeader("Authorization")
		if !strings.HasPrefix(authHeader, "Bearer ") {
			response.Unauthorized(c, "未登录或登录凭证缺失")
			c.Abort()
			return
		}
		rawToken := strings.TrimSpace(strings.TrimPrefix(authHeader, "Bearer "))
		claims, err := jwtSvc.Parse(rawToken)
		if err != nil {
			response.Unauthorized(c, "登录已过期或凭证无效，请重新登录")
			c.Abort()
			return
		}
		if jwtSvc.IsBlacklisted(c.Request.Context(), claims.ID) {
			response.Unauthorized(c, "登录凭证已注销，请重新登录")
			c.Abort()
			return
		}
		c.Set(CtxUsername, claims.Subject)
		c.Set(CtxRole, claims.Role)
		c.Set(CtxJTI, claims.ID)
		c.Next()
	}
}

func RequireAdmin() gin.HandlerFunc {
	return func(c *gin.Context) {
		if !IsAdmin(c) {
			response.Forbidden(c, "需要管理员权限")
			c.Abort()
			return
		}
		c.Next()
	}
}

func CurrentUsername(c *gin.Context) string {
	v, _ := c.Get(CtxUsername)
	s, _ := v.(string)
	return s
}

func CurrentRole(c *gin.Context) string {
	v, _ := c.Get(CtxRole)
	s, _ := v.(string)
	return s
}

func IsAdmin(c *gin.Context) bool {
	return strings.EqualFold(CurrentRole(c), "ADMIN")
}
