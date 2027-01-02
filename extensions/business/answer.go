package business

import (
	"bytes"
	"net/http"
	"regexp"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/tidwall/gjson"
)

var credential = regexp.MustCompile(`(?i)(?:bearer\s+|sk-|AIza|ghp_|(?:password|api[_-]?key|access_token)["']?\s*[:=]\s*["']?)[^\s"',;{}]+`)

// Only user text and publicly delivered answers belong in the archive.
// In particular, tool results are not questions and must not erase an
// earlier question in the same request.
func messageText(content gjson.Result) string {
	if content.Type == gjson.String {
		return content.Str
	}
	if content.IsObject() {
		switch content.Get("type").Str {
		case "text", "input_text", "output_text", "":
			if !content.Get("thought").Bool() {
				return content.Get("text").Str
			}
		}
		return ""
	}
	if !content.IsArray() {
		return ""
	}
	var out strings.Builder
	content.ForEach(func(_, p gjson.Result) bool {
		if p.IsObject() || p.Type == gjson.String {
			out.WriteString(messageText(p))
		}
		return true
	})
	return out.String()
}

func lastQuestion(b []byte) string {
	root := gjson.ParseBytes(b)
	for _, key := range []string{"messages", "input", "contents"} {
		messages := root.Get(key)
		if !messages.Exists() {
			continue
		}
		if messages.Type == gjson.String {
			return credential.ReplaceAllString(messages.Str, "[***]")
		}
		var last string
		var direct strings.Builder
		read := func(_, m gjson.Result) bool {
			role := m.Get("role").Str
			if role != "" && role != "user" {
				return true
			}
			kind := m.Get("type").Str
			if kind == "input_text" || m.Type == gjson.String {
				direct.WriteString(messageText(m))
				return true
			}
			if kind != "" && kind != "message" {
				return true
			}
			content := m.Get("content")
			if !content.Exists() {
				content = m.Get("parts")
			}
			if text := messageText(content); strings.TrimSpace(text) != "" {
				last = text
			}
			return true
		}
		if messages.IsArray() {
			messages.ForEach(read)
		} else {
			read(gjson.Result{}, messages)
		}
		if direct.Len() > 0 {
			last = direct.String()
		}
		if last != "" {
			return credential.ReplaceAllString(last, "[***]")
		}
	}
	return ""
}

// Preserve write and flush behavior. Process SSE as lines arrive so that long
// streams keep the visible answer rather than all transport frames.
type answerWriter struct {
	gin.ResponseWriter
	pending   bytes.Buffer
	answer    strings.Builder
	streaming bool
}

func (w *answerWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }
func (w *answerWriter) Write(p []byte) (int, error) {
	n, err := w.ResponseWriter.Write(p)
	w.pending.Write(p[:n])
	w.consume()
	return n, err
}
func (w *answerWriter) WriteString(s string) (int, error) {
	n, err := w.ResponseWriter.WriteString(s)
	w.pending.WriteString(s[:n])
	w.consume()
	return n, err
}
func (w *answerWriter) consume() {
	if !w.streaming {
		head := bytes.TrimSpace(w.pending.Bytes())
		if len(head) == 0 || head[0] == '{' || head[0] == '[' {
			return
		}
		w.streaming = true
	}
	for {
		idx := bytes.IndexByte(w.pending.Bytes(), '\n')
		if idx < 0 {
			return
		}
		w.event(w.pending.Next(idx + 1))
	}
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
	if v := root.Get("output_text"); v.Type == gjson.String {
		return v.Str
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

func (w *answerWriter) event(line []byte) {
	data, ok := bytes.CutPrefix(bytes.TrimSpace(line), []byte("data:"))
	if !ok || !gjson.ValidBytes(data) {
		return
	}
	e := gjson.ParseBytes(data)
	switch e.Get("type").Str {
	case "response.output_text.delta":
		w.answer.WriteString(e.Get("delta").Str)
	case "response.completed", "response.incomplete":
		if complete := wholeAnswer(e.Get("response")); complete != "" {
			w.answer.Reset()
			w.answer.WriteString(complete)
		}
	case "content_block_start":
		w.answer.WriteString(messageText(e.Get("content_block")))
	case "content_block_delta":
		if e.Get("delta.type").Str == "text_delta" {
			w.answer.WriteString(e.Get("delta.text").Str)
		}
	default:
		w.answer.WriteString(messageText(e.Get("choices.0.delta.content")))
		w.answer.WriteString(messageText(e.Get("candidates.0.content.parts")))
	}
}

func (w *answerWriter) text() string {
	b := w.pending.Bytes()
	if w.streaming {
		w.event(b)
	} else if gjson.ValidBytes(b) {
		root := gjson.ParseBytes(b)
		if root.IsArray() {
			root.ForEach(func(_, chunk gjson.Result) bool { w.answer.WriteString(wholeAnswer(chunk)); return true })
		} else {
			w.answer.WriteString(wholeAnswer(root))
		}
	}
	return credential.ReplaceAllString(w.answer.String(), "[***]")
}
