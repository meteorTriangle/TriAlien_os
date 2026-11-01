package rpc

import (
	"context"
	"errors"
	"net/http"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"webos/internal/vfs"
)

// ToStatus 把 VFS 錯誤轉為 gRPC status。訊息只使用 vfs.PathError.Error()（僅含虛擬路徑），
// 其他未知錯誤一律回傳通用訊息，避免洩漏實體路徑。
func ToStatus(err error) error {
	if err == nil {
		return nil
	}
	if _, ok := status.FromError(err); ok {
		return err
	}
	var code codes.Code
	switch {
	case errors.Is(err, context.Canceled):
		return status.Error(codes.Canceled, "canceled")
	case errors.Is(err, context.DeadlineExceeded):
		return status.Error(codes.DeadlineExceeded, "deadline exceeded")
	case errors.Is(err, vfs.ErrInvalidPath), errors.Is(err, vfs.ErrInvalidArgument), errors.Is(err, vfs.ErrUnsupported):
		code = codes.InvalidArgument
	case errors.Is(err, vfs.ErrUnknownVolume), errors.Is(err, vfs.ErrNotFound):
		code = codes.NotFound
	case errors.Is(err, vfs.ErrPermission), errors.Is(err, vfs.ErrEscape):
		code = codes.PermissionDenied
	case errors.Is(err, vfs.ErrExist):
		code = codes.AlreadyExists
	case errors.Is(err, vfs.ErrIsDir), errors.Is(err, vfs.ErrNotDir):
		code = codes.FailedPrecondition
	default:
		return status.Error(codes.Internal, "internal error")
	}
	var pe *vfs.PathError
	if errors.As(err, &pe) {
		return status.Error(code, pe.Error())
	}
	return status.Error(code, err.Error())
}

// HTTPStatus 把 gRPC 錯誤轉為 HTTP 狀態碼與可回傳給客戶端的訊息。
// internal 為 true 表示這是伺服器端問題，呼叫端應記錄日誌並回傳通用訊息。
func HTTPStatus(err error) (code int, msg string, internal bool) {
	st, _ := status.FromError(err)
	switch st.Code() {
	case codes.InvalidArgument, codes.OutOfRange:
		return http.StatusBadRequest, st.Message(), false
	case codes.Unauthenticated:
		return http.StatusUnauthorized, "unauthorized", false
	case codes.PermissionDenied:
		return http.StatusForbidden, st.Message(), false
	case codes.NotFound:
		return http.StatusNotFound, st.Message(), false
	case codes.AlreadyExists, codes.FailedPrecondition, codes.Aborted:
		return http.StatusConflict, st.Message(), false
	case codes.ResourceExhausted:
		return http.StatusTooManyRequests, st.Message(), false
	case codes.Canceled:
		return 499, "canceled", false
	case codes.DeadlineExceeded:
		return http.StatusGatewayTimeout, "timeout", true
	case codes.Unavailable:
		return http.StatusServiceUnavailable, "service unavailable", true
	default:
		return http.StatusInternalServerError, "internal error", true
	}
}
