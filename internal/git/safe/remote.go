package safe

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/netip"
	"net/url"
	"regexp"
	"strings"
	"time"
)

// RemotePolicy 決定哪些遠端可以使用。
type RemotePolicy struct {
	// AllowHTTP 允許 http://（明文；預設只有 https 與 ssh）。
	AllowHTTP bool
	// AllowPrivateHosts 允許 loopback、私有網段、link-local 的主機（區網內的 Gitea 等）。
	// 預設拒絕，避免 git-service 被當成存取內部服務（SSRF）的跳板。
	AllowPrivateHosts bool
	// AllowLocal 允許 `<volume>:/path` 形式的本機 repo（由呼叫端以 VFS 解析並檢查權限）。
	AllowLocal bool
}

// Remote 是通過驗證的遠端。
type Remote struct {
	Kind string // https | http | ssh | local
	// URL 是正規化後可交給 git 的網址（local 時是原本的 VFS 路徑，必須先由呼叫端解析成實體路徑）。
	URL  string
	Host string // 僅網路遠端
	User string // ssh 的使用者
	Path string
}

var (
	hostRe   = regexp.MustCompile(`^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$`)
	userRe   = regexp.MustCompile(`^[A-Za-z0-9_][A-Za-z0-9._-]{0,63}$`)
	localRe  = regexp.MustCompile(`^[a-z][a-z0-9_-]{0,31}:/[^\x00-\x1f]*$`)
	scpRe    = regexp.MustCompile(`^([A-Za-z0-9_][A-Za-z0-9._-]{0,63})@([A-Za-z0-9.\-\[\]:]+?):([^\x00-\x1f\\]+)$`)
	cgnat    = netip.MustParsePrefix("100.64.0.0/10")
	benchnet = netip.MustParsePrefix("198.18.0.0/15")
)

// ValidateRemote 檢查使用者提供的遠端位置。拒絕：ext::／fd:: 等 transport helper、git://、file://、絕對路徑、
// 以 '-' 開頭的主機或使用者（參數注入）、內嵌密碼、控制字元與空白；預設也拒絕私有網段主機。
func ValidateRemote(raw string, p RemotePolicy) (Remote, error) {
	s := strings.TrimSpace(raw)
	if s == "" || len(s) > 2048 {
		return Remote{}, errors.New("remote: empty or too long")
	}
	for _, c := range s {
		if c < 0x20 || c == 0x7f || c == ' ' || c == '\\' {
			return Remote{}, errors.New("remote: contains control characters, spaces or backslashes")
		}
	}
	if strings.HasPrefix(s, "-") || strings.Contains(s, "::") {
		return Remote{}, errors.New("remote: transport helpers and options are not allowed")
	}
	if strings.Contains(s, "://") {
		u, err := url.Parse(s)
		if err != nil {
			return Remote{}, fmt.Errorf("remote: %w", err)
		}
		switch u.Scheme {
		case "https":
		case "http":
			if !p.AllowHTTP {
				return Remote{}, errors.New("remote: plain http is not allowed")
			}
		case "ssh":
		default:
			return Remote{}, fmt.Errorf("remote: scheme %q is not allowed", u.Scheme)
		}
		if _, hasPw := u.User.Password(); hasPw {
			return Remote{}, errors.New("remote: embedded passwords are not allowed (store the credential instead)")
		}
		user := u.User.Username()
		if u.Scheme != "ssh" && user != "" {
			return Remote{}, errors.New("remote: embedded user names are only allowed for ssh")
		}
		if user != "" && !userRe.MatchString(user) {
			return Remote{}, errors.New("remote: invalid user name")
		}
		host := strings.ToLower(u.Hostname())
		if err := checkHost(host, p); err != nil {
			return Remote{}, err
		}
		if u.Path == "" || u.Path == "/" {
			return Remote{}, errors.New("remote: missing repository path")
		}
		if u.RawQuery != "" || u.Fragment != "" {
			return Remote{}, errors.New("remote: query and fragment are not allowed")
		}
		canon := u.Scheme + "://"
		if user != "" {
			canon += user + "@"
		}
		hostPort := host
		if strings.Contains(host, ":") {
			hostPort = "[" + host + "]"
		}
		if port := u.Port(); port != "" {
			hostPort += ":" + port
		}
		return Remote{Kind: u.Scheme, URL: canon + hostPort + u.EscapedPath(), Host: host, User: user, Path: u.Path}, nil
	}
	if m := scpRe.FindStringSubmatch(s); m != nil {
		host := strings.ToLower(strings.Trim(m[2], "[]"))
		if err := checkHost(host, p); err != nil {
			return Remote{}, err
		}
		path := m[3]
		if !strings.HasPrefix(path, "/") {
			path = "/" + path
		}
		hostPort := host
		if strings.Contains(host, ":") {
			hostPort = "[" + host + "]"
		}
		return Remote{Kind: "ssh", URL: "ssh://" + m[1] + "@" + hostPort + path, Host: host, User: m[1], Path: path}, nil
	}
	if localRe.MatchString(s) {
		if !p.AllowLocal {
			return Remote{}, errors.New("remote: local repositories are not allowed here")
		}
		if strings.Contains(s, "/../") || strings.HasSuffix(s, "/..") {
			return Remote{}, errors.New("remote: path must not contain '..'")
		}
		return Remote{Kind: "local", URL: s, Path: s}, nil
	}
	return Remote{}, errors.New("remote: expected https://…, ssh://…, user@host:path or <volume>:/path")
}

func checkHost(host string, p RemotePolicy) error {
	if host == "" || strings.HasPrefix(host, "-") {
		return errors.New("remote: invalid host")
	}
	if ip, err := netip.ParseAddr(host); err == nil {
		if !p.AllowPrivateHosts && isPrivate(ip) {
			return errors.New("remote: private, loopback and link-local addresses are not allowed")
		}
		return nil
	}
	if !hostRe.MatchString(host) {
		return errors.New("remote: invalid host name")
	}
	if !p.AllowPrivateHosts && (host == "localhost" || strings.HasSuffix(host, ".localhost") || strings.HasSuffix(host, ".local") ||
		strings.HasSuffix(host, ".internal") || strings.HasSuffix(host, ".lan") || !strings.Contains(host, ".")) {
		return errors.New("remote: local host names are not allowed")
	}
	return nil
}

func isPrivate(ip netip.Addr) bool {
	ip = ip.Unmap()
	return ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsMulticast() ||
		ip.IsUnspecified() || cgnat.Contains(ip) || benchnet.Contains(ip)
}

// CheckHostPublic 解析主機名稱並拒絕解析到私有位址者（best-effort：解析與連線之間仍可能被 DNS rebinding 改變）。
func CheckHostPublic(ctx context.Context, host string) error {
	if ip, err := netip.ParseAddr(host); err == nil {
		if isPrivate(ip) {
			return errors.New("remote resolves to a private address")
		}
		return nil
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	addrs, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
	if err != nil {
		return fmt.Errorf("resolve %s: %w", host, err)
	}
	for _, a := range addrs {
		if isPrivate(a) {
			return fmt.Errorf("%s resolves to a private address (%s)", host, a)
		}
	}
	return nil
}
