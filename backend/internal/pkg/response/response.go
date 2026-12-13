package response

import (
	"net/http"

	"github.com/gin-gonic/gin"
)

// APIResponse matches Java's ApiResponse<T>(boolean success, String message, T data).
type APIResponse struct {
	Success bool   `json:"success"`
	Message string `json:"message"`
	Data    any    `json:"data"`
}

func OK(c *gin.Context, data any) {
	c.JSON(http.StatusOK, APIResponse{
		Success: true,
		Message: "ok",
		Data:    data,
	})
}

func OKMsg(c *gin.Context, msg string, data any) {
	c.JSON(http.StatusOK, APIResponse{
		Success: true,
		Message: msg,
		Data:    data,
	})
}

func Error(c *gin.Context, status int, msg string) {
	c.JSON(status, APIResponse{
		Success: false,
		Message: msg,
		Data:    nil,
	})
}

func BadRequest(c *gin.Context, msg string) {
	Error(c, http.StatusBadRequest, msg)
}

func Unauthorized(c *gin.Context, msg string) {
	Error(c, http.StatusUnauthorized, msg)
}

func Forbidden(c *gin.Context, msg string) {
	Error(c, http.StatusForbidden, msg)
}

func NotFound(c *gin.Context, msg string) {
	Error(c, http.StatusNotFound, msg)
}

func InternalError(c *gin.Context, msg string) {
	Error(c, http.StatusInternalServerError, msg)
}
