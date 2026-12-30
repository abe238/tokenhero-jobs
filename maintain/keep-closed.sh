#!/bin/bash
# During the test only the maker can open issues or comment here. GitHub ends such a limit after six months at most,
# so this renews it once a week, reads it back, and sends a message when that fails. It runs once and ends: nothing to loop.
# Turn it off: maintain/keep-closed.sh off      Look: maintain/keep-closed.sh status
set -u
REPO=abe238/tokenhero-jobs LABEL=com.local.tokenhero-keep-closed
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist" HERE="$(cd "$(dirname "$0")" && pwd)/keep-closed.sh"
tell() { echo "$(date '+%F %T') $1"; printf '%s\n' "$1" | "${TG_SEND:-$HOME/.local/bin/tg-send}" >/dev/null 2>&1 || echo "The message could not be sent."; }
days() { gh api "repos/$REPO/interaction-limits" -q 'select(.limit=="collaborators_only") | ((.expires_at|fromdateiso8601)-now)/86400|floor' 2>/dev/null; }
case "${1:-renew}" in
  renew)
    # Opened to others: the limit must go, and so must this job. A person does both.
    open=$(gh api "repos/$REPO/contents/tokenhero.json" -H "Accept: application/vnd.github.raw" -q '.requests != false') || { tell "TokenHero: could not read the settings of $REPO, so the limit on comments was not renewed. Check: $HERE status"; exit 1; }
    [ "$open" = false ] || { tell "TokenHero is open to requests now, so I no longer renew the limit on comments. Turn this job off: $HERE off"; exit 0; }
    gh api -X PUT "repos/$REPO/interaction-limits" -f limit=collaborators_only -f expiry=six_months >/dev/null 2>&1
    left=$(days); case "$left" in ""|*[!0-9]*) left=0 ;; esac; [ "$left" -gt 150 ] || { tell "TokenHero: the limit on comments in $REPO was not renewed ($left days left). Strangers may be able to comment. Check: $HERE status"; exit 1; }
    echo "$(date '+%F %T') Only collaborators can comment, for $left more days." ;;
  on)
    cat > "$PLIST" <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>$HERE</string></array>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>/opt/homebrew/bin:/usr/bin:/bin</string></dict>
  <key>StartCalendarInterval</key><dict><key>Weekday</key><integer>1</integer><key>Hour</key><integer>9</integer><key>Minute</key><integer>10</integer></dict>
  <key>StandardOutPath</key><string>$HOME/Library/Logs/tokenhero-keep-closed.log</string>
  <key>StandardErrorPath</key><string>$HOME/Library/Logs/tokenhero-keep-closed.log</string>
</dict></plist>
P
    plutil -lint -s "$PLIST" && launchctl bootstrap "gui/$(id -u)" "$PLIST" && echo "On: every Monday at 9:10." ;;
  off) rm -f "$PLIST"; launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null; echo "Off. The current limit ends by itself, or remove it in the repository's settings." ;;
  status) echo "Days left: $(days)"; launchctl print "gui/$(id -u)/$LABEL" 2>/dev/null | grep -E "state|last exit" || echo "The weekly job is off."; tail -3 "$HOME/Library/Logs/tokenhero-keep-closed.log" 2>/dev/null ;;
  *) echo "Use: renew, on, off or status"; exit 2 ;;
esac
