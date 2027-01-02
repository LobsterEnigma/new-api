package business

import (
	"cmp"
	"hash/maphash"
	"net/netip"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/gin-gonic/gin"
)

const Sharing = "sharing-review"
const Conversations = "conversation-review"

// Replacing a buffer on disable also isolates requests that finish after a
// disable/re-enable cycle. Keep observations local to this process.
type window[T any] struct {
	mu        sync.Mutex
	ttl       time.Duration
	limit     int
	items     []T
	timestamp func(T) int64
	timer     *time.Timer
	closed    bool
}

func (w *window[T]) expire(now int64) {
	for len(w.items) > 0 && w.timestamp(w.items[0]) <= now-int64(w.ttl/time.Second) {
		clear(w.items[:1])
		w.items = w.items[1:]
	}
}

func (w *window[T]) sweep() {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.expire(time.Now().Unix())
	if len(w.items) > 0 {
		w.timer.Reset(time.Minute)
	} else {
		w.timer = nil
	}
}

func (w *window[T]) close() {
	if w == nil {
		return
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	w.closed = true
	if w.timer != nil {
		w.timer.Stop()
	}
	clear(w.items)
	w.items = nil
}

func (w *window[T]) add(v T) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.closed {
		return
	}
	if w.timer == nil {
		w.timer = time.AfterFunc(time.Minute, w.sweep)
	}
	if len(w.items) == w.limit {
		clear(w.items[:1])
		w.items = w.items[1:]
	}
	w.items = append(w.items, v)
}

func (w *window[T]) snapshot(now int64) []T {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.expire(now)
	return append([]T{}, w.items...)
}

type activity struct {
	UserID   int    `json:"user_id"`
	KeyID    int    `json:"key_id"`
	Username string `json:"username"`
	At       int64  `json:"at"`
}
type observation struct {
	activity
	network uint64
}
type marker struct {
	activity
	Calls    int  `json:"calls"`
	Networks int  `json:"networks"`
	Switches int  `json:"switches"`
	Flagged  bool `json:"flagged"`
}
type Conversation struct {
	UserID, KeyID                    int
	At                               int64
	Username, Model, Question, Reply string
}

type recordingSession struct{ enabled bool }

func ConversationsEnabled() bool { return chats.Load() != nil }

var traffic atomic.Pointer[window[observation]]
var chats atomic.Pointer[recordingSession]
var networkSeed = maphash.MakeSeed()

// Called under the option writer lock, including at startup.
func ConfigureReviews(raw string) {
	registry, _ := Parse(raw)
	if !registry.Enabled(Sharing) {
		traffic.Swap(nil).close()
	} else if traffic.Load() == nil {
		traffic.Store(&window[observation]{ttl: 10 * time.Minute, limit: 50000, timestamp: func(v observation) int64 { return v.At }})
	}
	if !registry.Enabled(Conversations) {
		chats.Store(nil)
	} else if chats.Load() == nil {
		chats.Store(&recordingSession{enabled: true})
	}
}

func networkID(raw string) (uint64, bool) {
	ip, err := netip.ParseAddr(raw)
	if err != nil || ip.IsUnspecified() {
		return 0, false
	}
	ip = ip.Unmap()
	bits := 64
	if ip.Is4() {
		bits = 24
	}
	prefix := netip.PrefixFrom(ip, bits).Masked()
	return maphash.Bytes(networkSeed, prefix.Addr().AsSlice()), true
}

func sharingReport(items []observation) []marker {
	type group struct {
		marker
		last uint64
		seen map[uint64]bool
	}
	groups := map[[2]int]*group{}
	for _, v := range items {
		id := [2]int{v.UserID, v.KeyID}
		g := groups[id]
		if g == nil {
			g = &group{seen: make(map[uint64]bool)}
			groups[id] = g
		}
		g.activity = v.activity
		if g.Calls > 0 && g.last != v.network {
			g.Switches++
		}
		g.Calls++
		g.last = v.network
		g.seen[v.network] = true
	}
	out := make([]marker, 0, len(groups))
	for _, g := range groups {
		g.Networks = len(g.seen)
		g.Flagged = g.Switches >= 4 || g.Networks >= 4 && g.Calls >= 6
		out = append(out, g.marker)
	}
	slices.SortFunc(out, func(a, b marker) int {
		if a.Flagged != b.Flagged {
			if a.Flagged {
				return -1
			}
			return 1
		}
		return cmp.Or(cmp.Compare(b.Switches, a.Switches), cmp.Compare(b.At, a.At), cmp.Compare(a.KeyID, b.KeyID))
	})
	return out
}

func SharingReport(c *gin.Context) {
	w := traffic.Load()
	if w == nil {
		c.AbortWithStatus(404)
		return
	}
	common.ApiSuccess(c, sharingReport(w.snapshot(time.Now().Unix())))
}

// Run after token validation and distribution, without touching request or
// settlement data when both extensions are disabled.
func ObserveCalls(c *gin.Context, model string, save func(Conversation) error) {
	networks, records := traffic.Load(), chats.Load()
	if networks == nil && records == nil || c.Request.Method != "POST" || c.GetInt("token_id") <= 0 || c.GetInt("id") <= 0 {
		c.Next()
		return
	}
	path := c.Request.URL.Path
	chat := path == "/v1/chat/completions" || path == "/v1/messages" || path == "/v1/responses" || strings.HasSuffix(path, ":generateContent") || strings.HasSuffix(path, ":streamGenerateContent")
	var capture *answerWriter
	var question string
	if records != nil && chat {
		if v, ok := c.Get(common.KeyBodyStorage); ok {
			if body, ok := v.(common.BodyStorage); ok && body.Size() <= 2<<20 {
				if b, err := body.Bytes(); err == nil {
					question = lastQuestion(b)
				}
			}
		}
		capture = &answerWriter{ResponseWriter: c.Writer}
		c.Writer = capture
		defer func() { c.Writer = capture.ResponseWriter }()
	}
	c.Next()
	if c.Writer.Status() < 200 || c.Writer.Status() >= 300 {
		return
	}
	a := activity{c.GetInt("id"), c.GetInt("token_id"), c.GetString("username"), time.Now().Unix()}
	if networks != nil && networks == traffic.Load() {
		if id, ok := networkID(c.ClientIP()); ok {
			networks.add(observation{a, id})
		}
	}
	if capture != nil && records == chats.Load() {
		answer := capture.text()
		if question != "" || answer != "" {
			if err := save(Conversation{UserID: a.UserID, KeyID: a.KeyID, Username: a.Username, At: a.At, Model: model, Question: question, Reply: answer}); err != nil {
				common.SysError(common.LogText("Failed to archive API conversation for user %d", a.UserID))
			}
		}
	}
}
