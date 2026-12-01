#!/bin/sh
# Wrapper for check-version.mjs. Same arguments. Without Node it can only show the latest version.
DIR="$(cd "$(dirname "$0")" && pwd)"
URL="https://raw.githubusercontent.com/Walkover-Web-Solution/otp-widget-builder/main/version.json"
if command -v node >/dev/null 2>&1; then
    exec node "$DIR/check-version.mjs" "$@"
fi
echo "Node.js was not found, so releases cannot be compared with this project's version."
echo "Latest published version file ($URL):"
if ! curl -fsSL "$URL" | sed -n '1,12p'; then
    echo "Could not fetch it. This does not mean the project is up to date."
    exit 2
fi
echo "Compare \"version\" above with the version in .msg91/otp-widget.json and read release_notes_url."
exit 2
