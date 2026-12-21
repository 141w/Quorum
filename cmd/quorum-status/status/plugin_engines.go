package status

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
)

type semver struct {
	major, minor, patch int
	prerelease          []string
}

// 与 src/semver.ts 的 VERSION_PATTERN / COMPARATOR_PATTERN 保持一致：
// 支持 major.minor[.patch][-prerelease][+build]，不接受前导 v 或四段版本号。
var (
	semverPattern     = regexp.MustCompile(`^(\d+)\.(\d+)(?:\.(\d+))?(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$`)
	comparatorPattern = regexp.MustCompile(`^(>=|<=|>|<|=|\^|~)?\s*(.+)$`)
)

func parseSemver(raw string) (semver, bool) {
	m := semverPattern.FindStringSubmatch(strings.TrimSpace(raw))
	if m == nil {
		return semver{}, false
	}
	out := semver{}
	for i, group := range []int{1, 2, 3} {
		if m[group] == "" {
			if i == 2 {
				continue // partial version: missing patch 归一化为 0
			}
			return semver{}, false
		}
		n, err := strconv.Atoi(m[group])
		if err != nil {
			return semver{}, false
		}
		switch i {
		case 0:
			out.major = n
		case 1:
			out.minor = n
		case 2:
			out.patch = n
		}
	}
	if m[4] != "" {
		for _, id := range strings.Split(m[4], ".") {
			if numericPrerelease(id) && len(id) > 1 && strings.HasPrefix(id, "0") {
				return semver{}, false
			}
			out.prerelease = append(out.prerelease, id)
		}
	}
	return out, true
}

func numericPrerelease(s string) bool {
	if s == "" {
		return false
	}
	for _, r := range s {
		if r < '0' || r > '9' {
			return false
		}
	}
	return true
}

func compareSemver(a, b semver) int {
	if a.major != b.major {
		if a.major < b.major {
			return -1
		}
		return 1
	}
	if a.minor != b.minor {
		if a.minor < b.minor {
			return -1
		}
		return 1
	}
	if a.patch != b.patch {
		if a.patch < b.patch {
			return -1
		}
		return 1
	}
	if len(a.prerelease) == 0 && len(b.prerelease) == 0 {
		return 0
	}
	if len(a.prerelease) == 0 {
		return 1
	}
	if len(b.prerelease) == 0 {
		return -1
	}
	for i := 0; i < len(a.prerelease) || i < len(b.prerelease); i++ {
		if i >= len(a.prerelease) {
			return -1
		}
		if i >= len(b.prerelease) {
			return 1
		}
		left, right := a.prerelease[i], b.prerelease[i]
		if left == right {
			continue
		}
		leftNum, rightNum := numericPrerelease(left), numericPrerelease(right)
		if leftNum && rightNum {
			if len(left) != len(right) {
				if len(left) < len(right) {
					return -1
				}
				return 1
			}
			if left < right {
				return -1
			}
			return 1
		}
		if leftNum {
			return -1
		}
		if rightNum {
			return 1
		}
		if left < right {
			return -1
		}
		return 1
	}
	return 0
}

func caretUpper(v semver) semver {
	if v.major > 0 {
		return semver{major: v.major + 1}
	}
	if v.minor > 0 {
		return semver{minor: v.minor + 1}
	}
	return semver{patch: v.patch + 1}
}

func tildeUpper(v semver) semver {
	return semver{major: v.major, minor: v.minor + 1}
}

func matchComparator(current semver, clause string) bool {
	clause = strings.TrimSpace(clause)
	if clause == "" {
		return true
	}
	m := comparatorPattern.FindStringSubmatch(clause)
	if m == nil {
		return false
	}
	operator := m[1]
	target, ok := parseSemver(m[2])
	if !ok {
		return false
	}
	cmp := compareSemver(current, target)
	switch operator {
	case "", "=":
		return cmp == 0
	case ">":
		return cmp > 0
	case ">=":
		return cmp >= 0
	case "<":
		return cmp < 0
	case "<=":
		return cmp <= 0
	case "^":
		return cmp >= 0 && compareSemver(current, caretUpper(target)) < 0
	case "~":
		return cmp >= 0 && compareSemver(current, tildeUpper(target)) < 0
	}
	return false
}

// satisfiesRange 支持与 TS 侧一致的子集：比较符、^、~、空格与集、|| 或集。
func satisfiesRange(currentRaw, rangeExpr string) bool {
	if strings.TrimSpace(rangeExpr) == "" {
		return true
	}
	current, ok := parseSemver(currentRaw)
	if !ok {
		return false
	}
	for _, alternative := range strings.Split(rangeExpr, "||") {
		clauses := strings.Fields(alternative)
		if len(clauses) == 0 {
			continue
		}
		all := true
		for _, clause := range clauses {
			if !matchComparator(current, clause) {
				all = false
				break
			}
		}
		if all {
			return true
		}
	}
	return false
}

// checkEngines 校验 engines.quorum；返回错误信息用于拒绝加载。
func checkEngines(m PluginManifest, hostVersion string) error {
	rangeExpr := strings.TrimSpace(m.Engines.Quorum)
	if rangeExpr == "" {
		return nil
	}
	if hostVersion == "" || hostVersion == "dev" {
		return nil
	}
	if !satisfiesRange(hostVersion, rangeExpr) {
		return fmt.Errorf("插件要求 Quorum %s，当前 %s 不满足", rangeExpr, hostVersion)
	}
	return nil
}
