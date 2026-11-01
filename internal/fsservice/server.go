// Package fsservice 以 gRPC FileService 包裝 VFS。
package fsservice

import (
	"context"
	"errors"
	"log/slog"

	"google.golang.org/protobuf/types/known/timestamppb"

	"webos/internal/eventbus"
	fsv1 "webos/internal/pb/webos/fs/v1"
	"webos/internal/rpc"
	"webos/internal/vfs"
)

// TopicPrefix 是 VFS 事件在匯流排上的主題前綴（主題為 "fs.<type>"）。
const TopicPrefix = "fs."

// watchBuffer 是每個 Watch 串流的事件緩衝；滿了丟棄最舊事件。
const watchBuffer = 256

// PublishTo 回傳可作為 vfs.Options.OnEvent 的函式，把事件發布到 bus。
func PublishTo(bus *eventbus.Bus) func(vfs.Event) {
	return func(ev vfs.Event) { bus.Publish(TopicPrefix+string(ev.Type), ev) }
}

// Server 實作 fsv1.FileServiceServer。
type Server struct {
	fsv1.UnimplementedFileServiceServer
	vfs    *vfs.VFS
	bus    *eventbus.Bus
	logger *slog.Logger
}

// New 建立服務；v 的 OnEvent 應設為 PublishTo(bus)。
func New(v *vfs.VFS, bus *eventbus.Bus, logger *slog.Logger) *Server {
	return &Server{vfs: v, bus: bus, logger: logger}
}

// ToProto 轉換 FileInfo。
func ToProto(fi vfs.FileInfo) *fsv1.FileInfo {
	return &fsv1.FileInfo{
		Name: fi.Name, Path: fi.Path, Size: fi.Size, ModTime: timestamppb.New(fi.ModTime),
		IsDir: fi.IsDir, IsSymlink: fi.IsSymlink,
	}
}

// FromProto 轉換 FileInfo。
func FromProto(fi *fsv1.FileInfo) vfs.FileInfo {
	return vfs.FileInfo{
		Name: fi.GetName(), Path: fi.GetPath(), Size: fi.GetSize(), ModTime: fi.GetModTime().AsTime(),
		IsDir: fi.GetIsDir(), IsSymlink: fi.GetIsSymlink(),
	}
}

func toProtoList(in []vfs.FileInfo) []*fsv1.FileInfo {
	out := make([]*fsv1.FileInfo, len(in))
	for i, fi := range in {
		out[i] = ToProto(fi)
	}
	return out
}

// fail 記錄 I/O 類錯誤的原因（僅伺服器日誌），並回傳不含實體路徑的 status。
func (s *Server) fail(ctx context.Context, err error) error {
	var pe *vfs.PathError
	if errors.As(err, &pe) && errors.Is(err, vfs.ErrIO) {
		s.logger.ErrorContext(ctx, "vfs i/o error", "op", pe.Op, "path", pe.Path, "cause", pe.Cause())
	}
	return rpc.ToStatus(err)
}

func (s *Server) Stat(ctx context.Context, req *fsv1.StatRequest) (*fsv1.StatResponse, error) {
	p, err := rpc.RequirePrincipal(ctx)
	if err != nil {
		return nil, err
	}
	fi, err := s.vfs.Stat(ctx, p, req.GetPath())
	if err != nil {
		return nil, s.fail(ctx, err)
	}
	return &fsv1.StatResponse{Info: ToProto(fi)}, nil
}

func (s *Server) List(ctx context.Context, req *fsv1.ListRequest) (*fsv1.ListResponse, error) {
	p, err := rpc.RequirePrincipal(ctx)
	if err != nil {
		return nil, err
	}
	l, err := s.vfs.List(ctx, p, req.GetPath())
	if err != nil {
		return nil, s.fail(ctx, err)
	}
	return &fsv1.ListResponse{Entries: toProtoList(l)}, nil
}

func (s *Server) Mkdir(ctx context.Context, req *fsv1.MkdirRequest) (*fsv1.MkdirResponse, error) {
	p, err := rpc.RequirePrincipal(ctx)
	if err != nil {
		return nil, err
	}
	fi, err := s.vfs.Mkdir(ctx, p, req.GetPath())
	if err != nil {
		return nil, s.fail(ctx, err)
	}
	return &fsv1.MkdirResponse{Info: ToProto(fi)}, nil
}

func (s *Server) Move(ctx context.Context, req *fsv1.MoveRequest) (*fsv1.MoveResponse, error) {
	p, err := rpc.RequirePrincipal(ctx)
	if err != nil {
		return nil, err
	}
	if err := s.vfs.Move(ctx, p, req.GetSrc(), req.GetDst()); err != nil {
		return nil, s.fail(ctx, err)
	}
	return &fsv1.MoveResponse{}, nil
}

func (s *Server) Copy(ctx context.Context, req *fsv1.CopyRequest) (*fsv1.CopyResponse, error) {
	p, err := rpc.RequirePrincipal(ctx)
	if err != nil {
		return nil, err
	}
	if err := s.vfs.Copy(ctx, p, req.GetSrc(), req.GetDst()); err != nil {
		return nil, s.fail(ctx, err)
	}
	return &fsv1.CopyResponse{}, nil
}

func (s *Server) Delete(ctx context.Context, req *fsv1.DeleteRequest) (*fsv1.DeleteResponse, error) {
	p, err := rpc.RequirePrincipal(ctx)
	if err != nil {
		return nil, err
	}
	if err := s.vfs.Delete(ctx, p, req.GetPath()); err != nil {
		return nil, s.fail(ctx, err)
	}
	return &fsv1.DeleteResponse{}, nil
}

func (s *Server) Search(ctx context.Context, req *fsv1.SearchRequest) (*fsv1.SearchResponse, error) {
	p, err := rpc.RequirePrincipal(ctx)
	if err != nil {
		return nil, err
	}
	l, err := s.vfs.Search(ctx, p, req.GetPath(), req.GetQuery(), int(req.GetLimit()))
	if err != nil {
		return nil, s.fail(ctx, err)
	}
	return &fsv1.SearchResponse{Entries: toProtoList(l)}, nil
}

// Watch 串流呼叫者可見的變動事件（以 VFS.CanSee 過濾），直到客戶端取消或服務關閉。
func (s *Server) Watch(_ *fsv1.WatchRequest, stream fsv1.FileService_WatchServer) error {
	ctx := stream.Context()
	p, err := rpc.RequirePrincipal(ctx)
	if err != nil {
		return err
	}
	sub := s.bus.Subscribe(eventbus.SubscribeOptions{
		Topics: []string{TopicPrefix + "*"},
		Buffer: watchBuffer,
		Policy: eventbus.DropOldest,
		Filter: func(m eventbus.Message) bool {
			ev, ok := m.Data.(vfs.Event)
			return ok && s.vfs.CanSee(p, ev)
		},
	})
	defer sub.Close()
	// 先送出標頭，讓客戶端知道訂閱已建立（避免訂閱前的事件競賽）。
	if err := stream.SendHeader(nil); err != nil {
		return err
	}
	for {
		select {
		case <-ctx.Done():
			return nil
		case m, ok := <-sub.C():
			if !ok {
				return nil
			}
			ev := m.Data.(vfs.Event)
			if err := stream.Send(&fsv1.WatchResponse{Type: string(ev.Type), Path: ev.Path, OldPath: ev.OldPath, UserId: ev.UserID}); err != nil {
				return err
			}
		}
	}
}
