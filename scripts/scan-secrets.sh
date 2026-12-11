#!/bin/bash
# Secret Scanner - Pre-commit Hook Alternative
# Führt lokale Scans auf potenzielle Secrets im Code durch

set -e

echo "🔍 Scanning for secrets..."

# Farben für Output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

# Patterns für Secrets
SECRET_PATTERNS=(
    'sk_live_[a-zA-Z0-9]{24,}'           # Stripe live key
    'sk_test_[a-zA-Z0-9]{24,}'           # Stripe test key
    'rk_live_[a-zA-Z0-9]{24,}'           # Stripe restricted key
    'pk_live_[a-zA-Z0-9]{24,}'           # Stripe publishable key
    'whsec_[a-zA-Z0-9]{24,}'             # Stripe webhook secret
    'AIza[0-9A-Za-z_-]{35}'              # Google API key
    'ghp_[0-9A-Za-z]{36}'                # GitHub personal token
    'gho_[0-9A-Za-z]{36}'                # GitHub OAuth token
    'xoxb-[0-9A-Za-z]{10,}'              # Slack bot token
    'xoxp-[0-9A-Za-z]{10,}'              # Slack user token
    'eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]*' # JWT tokens
    'mongodb\+srv://[^[:space:]]+'       # MongoDB connection strings
    'postgres://[^[:space:]]+'           # PostgreSQL connection strings
    'mysql://[^[:space:]]+'              # MySQL connection strings
    'redis://[^[:space:]]+'              # Redis connection strings
    'AWS_SECRET_ACCESS_KEY=[A-Za-z0-9/+=]{40}'
    'AWS_ACCESS_KEY_ID=[A-Z0-9]{20}'
    'password\s*[:=]\s*["\x27][^"\x27]+["\x27]'  # Hardcoded passwords
    'secret\s*[:=]\s*["\x27][^"\x27]+["\x27]'     # Hardcoded secrets
    'token\s*[:=]\s*["\x27][^"\x27]+["\x27]'      # Hardcoded tokens
    'api_key\s*[:=]\s*["\x27][^"\x27]+["\x27]'    # Hardcoded API keys
    'apikey\s*[:=]\s*["\x27][^"\x27]+["\x27]'     # Hardcoded API keys
)

FOUND_SECRETS=0

for pattern in "${SECRET_PATTERNS[@]}"; do
    # Suche nach Patterns in der Staging-Area
    MATCHES=$(git diff --cached --name-only --diff-filter=ACM | xargs grep -lE "$pattern" 2>/dev/null || true)
    
    if [ -n "$MATCHES" ]; then
        echo -e "${RED}⚠️  Potential secret found in:${NC}"
        echo "$MATCHES" | while read -r file; do
            echo "   - $file"
        done
        FOUND_SECRETS=$((FOUND_SECRETS + 1))
    fi
done

if [ $FOUND_SECRETS -gt 0 ]; then
    echo -e "${RED}❌ Found $FOUND_SECRETS potential secret(s)!${NC}"
    echo -e "${YELLOW}   Review the files above before committing.${NC}"
    echo -e "${YELLOW}   If these are false positives, add them to .secrets.baseline${NC}"
    exit 1
else
    echo -e "${GREEN}✅ No secrets detected.${NC}"
    exit 0
fi
