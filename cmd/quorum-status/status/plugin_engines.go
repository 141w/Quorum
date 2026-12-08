package status

import (
	"fmt"
	"strconv"
	"strings"
)

type semver struct{ major, minor, patch int }

func parseSemver(raw string) (semver, bool) {
	s := strings.TrimSpace(raw)
	s = strings.TrimPrefix(s, "v")
	parts := strings.SplitN(s, ".", 3)
	if len(parts) < 3 {
		return semver{}, false
	}
	out := semver{}
	for i, part := range parts {
		digits := part
		for j, r := range part {
			if r < '0' || r > '9' {
				digits = part[:j]
				break
			}
		}
		if digits == "" {
			return semver{}, false
		}
		n, err := strconv.Atoi(digits)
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
	return out, true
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
	operators := []string{">=", "<=", ">", "<", "=", "^", "~"}
	operator := ""
	rest := clause
	for _, op := range operators {
		if strings.HasPrefix(clause, op) {
			operator = op
			rest = strings.TrimSpace(clause[len(op):])
			break
		}
	}
	target, ok := parseSemver(rest)
	if !ok {
		return false
	}
	cmp := compareSemver(current, target)
	switch operator {
	case "", "=":
		// 无运算符等价于精确匹配：原来 case "": 是空实现，导致精确版本恒 false。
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
