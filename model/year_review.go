package model

import (
	"cmp"
	"context"
	"maps"
	"slices"
	"time"
)

type ReviewModel struct {
	Name     string `json:"name"`
	Requests int64  `json:"requests"`
	Tokens   int64  `json:"tokens"`
}

type YearReview struct {
	Year       int           `json:"year"`
	Requests   int64         `json:"requests"`
	Tokens     int64         `json:"tokens"`
	ActiveDays int           `json:"active_days"`
	Streak     int           `json:"streak"`
	Monthly    [12]int64     `json:"monthly"`
	ModelCount int           `json:"model_count"`
	Favorites  []ReviewModel `json:"favorites"`
}

// Hourly dashboard data is stored on UTC hour boundaries. Use the same
// UTC+8 calendar for every viewer, including users abroad.
func GetYearReview(ctx context.Context, userID, year int) (YearReview, error) {
	zone := time.FixedZone("UTC+8", 8*3600)
	start := time.Date(year, 1, 1, 0, 0, 0, 0, zone)
	end := start.AddDate(1, 0, 0)
	result := YearReview{Year: year, Favorites: []ReviewModel{}}
	if userID <= 0 {
		return result, nil
	}
	rows, err := DB.WithContext(ctx).Model(&QuotaData{}).
		Select("created_at, model_name, count, token_used").
		Where("user_id = ? AND created_at >= ? AND created_at < ? AND count > 0", userID, start.Unix(), end.Unix()).Rows()
	if err != nil {
		return result, err
	}
	defer rows.Close()
	var days [366]bool
	models := map[string]ReviewModel{}
	for rows.Next() {
		var ts, requests, tokens int64
		var name string
		if err := rows.Scan(&ts, &name, &requests, &tokens); err != nil {
			return result, err
		}
		date := time.Unix(ts, 0).In(zone)
		days[date.YearDay()-1] = true
		result.Monthly[date.Month()-1] += tokens
		result.Requests += requests
		result.Tokens += tokens
		if name != "" {
			entry := models[name]
			entry.Name = name
			entry.Requests += requests
			entry.Tokens += tokens
			models[name] = entry
		}
	}
	if err := rows.Err(); err != nil {
		return result, err
	}
	consecutive := 0
	for _, active := range days {
		if !active {
			consecutive = 0
			continue
		}
		result.ActiveDays++
		consecutive++
		result.Streak = max(result.Streak, consecutive)
	}
	ranking := slices.SortedFunc(maps.Values(models), func(a, b ReviewModel) int {
		return cmp.Or(cmp.Compare(b.Requests, a.Requests), cmp.Compare(b.Tokens, a.Tokens), cmp.Compare(a.Name, b.Name))
	})
	result.ModelCount = len(ranking)
	result.Favorites = append(result.Favorites, ranking[:min(3, len(ranking))]...)
	return result, nil
}
