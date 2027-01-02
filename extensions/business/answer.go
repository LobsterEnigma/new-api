package business

import (
	"bytes"
	"net/http"
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"github.com/tidwall/gjson"
)

const maxAnswerBytes = 256 << 10
const maxTextBytes = 8192

var credential = regexp.MustCompile(`(?i)(?:bearer\s+|sk-|AIza|ghp_|(?:password|api[_-]?key|access_token)["']?\s*[:=]\s*["']?)[^\s"',;{}]+`)

func excerpt(s string) string {
	s = credential.ReplaceAllString(s, "[***]")
	if len(s) <= maxTextBytes {
		return strings.Clone(s)
	}
	end := maxTextBytes
	for !utf8.RuneStart(s[end]) {
		end--
	}
	return s[:end] + "…"
}

// Extract visible text only. Ignore instructions, reasoning, tools and media.
func messageText(content gjson.Result) string {
	if content.Type == gjson.String {
		return content.Str
	}
	if !content.IsArray() {
		return ""
	}
	var text strings.Builder
	content.ForEach(func(_, p gjson.Result) bool {
		switch p.Get("type").Str {
		case "text", "input_text", "output_text", "":
			if !p.Get("thought").Bool() {
				text.WriteString(p.Get("text").Str)
			}
		}
		return true
	})
	return text.String()
}

func lastQuestion(b []byte) string {
	root := gjson.ParseBytes(b)
	messages := root.Get("messages")
	if !messages.Exists() {
		messages = root.Get("input")
	}
	if messages.Type == gjson.String {
		return excerpt(messages.Str)
	}
	if !messages.Exists() {
		messages = root.Get("contents")
	}
	var question string
	messages.ForEach(func(_, m gjson.Result) bool {
		if m.Get("role").Str == "user" {
			content := m.Get("content")
			if !content.Exists() {
				content = m.Get("parts")
			}
			question = messageText(content)
		}
		return true
	})
	return excerpt(question)
}

// Forward every write and flush immediately, keeping a bounded copy of the
// delivered bytes. Never expose raw payloads, headers or error responses.
type answerWriter struct {
	gin.ResponseWriter
	buf bytes.Buffer
	cut bool
}

func (w *answerWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }
func (w *answerWriter) Write(p []byte) (int, error) {
	n, err := w.ResponseWriter.Write(p)
	size := min(n, maxAnswerBytes-w.buf.Len())
	w.buf.Write(p[:size])
	w.cut = w.cut || size < n
	return n, err
}
func (w *answerWriter) WriteString(s string) (int, error) {
	n, err := w.ResponseWriter.WriteString(s)
	size := min(n, maxAnswerBytes-w.buf.Len())
	w.buf.WriteString(s[:size])
	w.cut = w.cut || size < n
	return n, err
}

func wholeAnswer(root gjson.Result) string {
	if v := root.Get("choices.0.message.content"); v.Exists() {
		return messageText(v)
	}
	if v := root.Get("content"); v.Exists() {
		return messageText(v)
	}
	if v := root.Get("candidates.0.content.parts"); v.Exists() {
		return messageText(v)
	}
	var out strings.Builder
	root.Get("output").ForEach(func(_, m gjson.Result) bool {
		if m.Get("type").Str == "message" && m.Get("role").Str == "assistant" {
			out.WriteString(messageText(m.Get("content")))
		}
		return true
	})
	return out.String()
}

func (w *answerWriter) text() string {
	b := bytes.TrimSpace(w.buf.Bytes())
	if gjson.ValidBytes(b) {
		return excerpt(wholeAnswer(gjson.ParseBytes(b)))
	}
	var text strings.Builder
	for line := range strings.SplitSeq(string(b), "\n") {
		data, ok := strings.CutPrefix(line, "data:")
		if !ok || !gjson.Valid(data) {
			continue
		}
		e := gjson.Parse(data)
		switch e.Get("type").Str {
		case "response.output_text.delta":
			text.WriteString(e.Get("delta").Str)
		case "response.completed":
			if text.Len() == 0 {
				text.WriteString(wholeAnswer(e.Get("response")))
			}
		case "content_block_delta":
			if e.Get("delta.type").Str == "text_delta" {
				text.WriteString(e.Get("delta.text").Str)
			}
		default:
			text.WriteString(messageText(e.Get("choices.0.delta.content")))
			text.WriteString(messageText(e.Get("candidates.0.content.parts")))
		}
		if text.Len() > maxTextBytes {
			break
		}
	}
	if w.cut && text.Len() > 0 {
		text.WriteString("…")
	}
	return excerpt(text.String())
}
