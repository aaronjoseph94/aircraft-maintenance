#!/usr/bin/env bash
# Responsibility: Walks a person through the vendor's accounts and the staging
#   install, one checked step at a time.
# Layer: Script. Run by hand from a clone, never in CI; reads and sets GitHub
#   settings through gh, and never takes a secret.
# Dependencies: gh (signed in), node after npm ci, curl,
#   scripts/install-overlay.mjs.
#
# Each secret goes from the provider's page straight into GitHub's settings,
# and the wizard checks it there by name only. The setup code is made on
# docs/guide/setup-code.html, as for a customer's install. Runbook:
# docs/runbooks/installs.md. Everything above the "STAGES" marker is the
# wizard library: do not hand-edit it.

set -euo pipefail

# ──────────────────────────────────────────────────────────────────────────
# Wizard library: delightful, consistent UX, identical across every wizard.
# ──────────────────────────────────────────────────────────────────────────

if [[ -t 1 ]] && command -v tput >/dev/null 2>&1 && [[ "$(tput colors 2>/dev/null || echo 0)" -ge 8 ]]; then
  BOLD=$(tput bold); DIM=$(tput dim); RESET=$(tput sgr0)
  BLUE=$(tput setaf 4); GREEN=$(tput setaf 2); YELLOW=$(tput setaf 3)
else
  BOLD=""; DIM=""; RESET=""; BLUE=""; GREEN=""; YELLOW=""
fi

# Author sets this at the top of the stages section.
TOTAL_STAGES=0

_STAGE_INDEX=0
ENV_FILE="${ENV_FILE:-.env}"
WRITTEN_ENV=()    # KEYs written to ENV_FILE this run
WRITTEN_SECRET=() # secret NAMEs set this run
SKIPPED=()        # things we couldn't do (e.g. gh missing)

# _clear wipes the terminal so only the current step is on screen. No-op when
# output isn't a terminal, so piped logs stay readable.
_clear() {
  [[ -t 1 ]] || return 0
  if command -v tput >/dev/null 2>&1 && tput clear 2>/dev/null; then return 0; fi
  printf '\033[2J\033[3J\033[H'
}

# banner "Title" shows the opening frame: what this wizard does.
banner() {
  _clear
  printf '\n%s%s  %s%s\n' "$BOLD" "$BLUE" "$1" "$RESET"
  printf '%s  %s stages%s\n\n' "$DIM" "$TOTAL_STAGES" "$RESET"
  printf '%s  You drive the browser; this wizard tells you exactly what to do and\n' "$DIM"
  printf '  captures the values you copy back. Stop any time with Ctrl-C and re-run\n'
  printf '  later, since it remembers values already saved.%s\n' "$RESET"
  pause "Ready to start?"
}

# stage "Name" clears the screen, then announces a stage and shows progress.
# Clearing keeps only the current step on screen.
stage() {
  _clear
  _STAGE_INDEX=$((_STAGE_INDEX + 1))
  printf '\n%s%s▸ Stage %s/%s · %s%s\n' \
    "$BOLD" "$BLUE" "$_STAGE_INDEX" "$TOTAL_STAGES" "$1" "$RESET"
}

# say "..." prints a plain instruction line.
say()  { printf '  %s\n' "$1"; }
# step "..." is a numbered-feeling action the human takes in the browser.
step() { printf '  %s•%s %s\n' "$BLUE" "$RESET" "$1"; }
note() { printf '  %s%s%s\n' "$DIM" "$1" "$RESET"; }
warn() { printf '  %s⚠ %s%s\n' "$YELLOW" "$1" "$RESET"; }

# open_url URL opens it in the human's browser, cross-platform incl. WSL.
open_url() {
  local url="$1"
  printf '  %s↗ opening%s %s\n' "$GREEN" "$RESET" "$url"
  { if   command -v wslview     >/dev/null 2>&1; then wslview "$url"
    elif command -v explorer.exe >/dev/null 2>&1; then explorer.exe "$url"
    elif command -v xdg-open    >/dev/null 2>&1; then xdg-open "$url"
    elif command -v open        >/dev/null 2>&1; then open "$url"
    else false; fi
  } >/dev/null 2>&1 || warn "couldn't open a browser, so visit it manually: $url"
}

# pause "msg" waits for the human to confirm they've done the manual part.
pause() {
  printf '  %s%s%s ' "$DIM" "${1:-Press Enter to continue}" "$RESET"
  read -r _ || true
}

# confirm "question" is a y/N gate; returns success on yes.
confirm() {
  local reply=""
  printf '  %s? %s [y/N] ' "$YELLOW" "$1"
  read -r reply || true
  [[ "$reply" =~ ^[Yy] ]]
}

# _existing KEY: current value of KEY in ENV_FILE, if any, with write_env's single
# quotes or a plain dotenv double-quoted value undone.
_existing() {
  [[ -f "$ENV_FILE" ]] || return 1
  local line value sq="'\\''"; line=$(grep -E "^${1}=" "$ENV_FILE" | tail -n1) || return 1
  value="${line#*=}"
  if [[ "$value" == \'*\' ]]; then value="${value:1:${#value}-2}"; value="${value//"$sq"/\'}"
  elif [[ "$value" == \"*\" ]]; then
    value="${value:1:${#value}-2}"
    [[ "$value" == *[\\\$\"]* ]] && return 1   # escapes, $ or ": can't decode safely; ask again
  fi
  printf '%s' "$value"
}

# ask KEY "Prompt" reads a value into $KEY. Offers the existing .env value as
# a default on re-runs (Enter keeps it). Visible input (non-secret), edited
# with Readline. Fails at EOF with no input.
ask() {
  local key="$1" prompt="$2" current input s=$'\001' e=$'\002' p rc=0
  current=$(_existing "$key" || true)
  # Readline needs the colour codes wrapped in \001..\002 to place the cursor.
  p="  $s$BOLD$e$prompt$s$RESET$e "
  [[ -n "$current" ]] && p+="$s$DIM$e[Enter keeps current]$s$RESET$e "
  read -e -r -p "$p" input || rc=1
  if (( rc )) && [[ -z "$input" ]]; then return 1; fi
  [[ -z "$input" && -n "$current" ]] && input="$current"
  printf -v "$key" '%s' "$input"
}

# ask_secret KEY "Prompt" is like ask, but input is hidden.
ask_secret() {
  local key="$1" prompt="$2" current input rc=0
  current=$(_existing "$key" || true)
  if [[ -n "$current" ]]; then
    printf '  %s%s%s %s[Enter keeps current]%s ' "$BOLD" "$prompt" "$RESET" "$DIM" "$RESET"
  else
    printf '  %s%s%s ' "$BOLD" "$prompt" "$RESET"
  fi
  read -rs input || rc=1
  printf '\n'
  if (( rc )) && [[ -z "$input" ]]; then return 1; fi
  [[ -z "$input" && -n "$current" ]] && input="$current"
  printf -v "$key" '%s' "$input"
}

# write_env KEY VALUE upserts KEY='VALUE' into ENV_FILE (replaces any existing
# line) and sets $KEY. Idempotent. Creates ENV_FILE at mode 0600; writes through
# a symlink and keeps an existing file's mode.
write_env() {
  local key="$1" value="$2" tmp sq="'\\''"
  [[ -e "$ENV_FILE" ]] || (umask 077 && : > "$ENV_FILE")
  tmp=$(mktemp)
  grep -vE "^${key}=" "$ENV_FILE" > "$tmp" || true
  printf "%s='%s'\n" "$key" "${value//\'/$sq}" >> "$tmp"
  cat "$tmp" > "$ENV_FILE"
  rm -f "$tmp"
  printf -v "$key" '%s' "$value"
  WRITTEN_ENV+=("$key")
  printf '  %s✓ wrote%s %s → %s\n' "$GREEN" "$RESET" "$key" "$ENV_FILE"
}

# set_secret NAME VALUE sets a GitHub Actions repo secret via gh. Falls back
# to a warning (and records it) if gh is unavailable or unauthenticated.
set_secret() {
  local name="$1" value="$2"
  if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
    if printf '%s' "$value" | gh secret set "$name" >/dev/null 2>&1; then
      WRITTEN_SECRET+=("$name")
      printf '  %s✓ set%s GitHub secret %s\n' "$GREEN" "$RESET" "$name"
      return
    fi
  fi
  SKIPPED+=("GitHub secret $name (set it manually: gh secret set $name)")
  warn "skipped GitHub secret $name: gh not ready; set it later"
}

# set_var NAME VALUE sets a GitHub Actions repo variable (non-secret).
set_var() {
  local name="$1" value="$2"
  if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
    if gh variable set "$name" --body "$value" >/dev/null 2>&1; then
      printf '  %s✓ set%s GitHub variable %s\n' "$GREEN" "$RESET" "$name"
      return
    fi
  fi
  SKIPPED+=("GitHub variable $name")
  warn "skipped GitHub variable $name, gh not ready; set it later"
}

# finish clears, then shows a closing summary of everything configured.
finish() {
  _clear
  printf '\n%s%s  ✓ Setup complete%s\n' "$BOLD" "$GREEN" "$RESET"
  (( ${#WRITTEN_ENV[@]} ))    && note "wrote ${#WRITTEN_ENV[@]} value(s) to $ENV_FILE: ${WRITTEN_ENV[*]}"
  (( ${#WRITTEN_SECRET[@]} )) && note "set ${#WRITTEN_SECRET[@]} GitHub secret(s): ${WRITTEN_SECRET[*]}"
  if (( ${#SKIPPED[@]} )); then
    printf '\n'; warn "still to do by hand:"
    for s in "${SKIPPED[@]}"; do note "  - $s"; done
  fi
  printf '\n'
}

# ──────────────────────────────────────────────────────────────────────────
# STAGES: one function per stage, run in STAGE_FUNCTIONS order by run_wizard,
# which also sets TOTAL_STAGES. The file runs only from its last line, so bash
# parses all of it before the first prompt and an edit mid-run can't break it.
# ──────────────────────────────────────────────────────────────────────────

# The staging install's GitHub environment, and its Worker's usual name.
readonly STAGING=staging
readonly DEFAULT_WORKER_NAME=records-staging
# The answers, kept so a rerun offers each one again (Enter keeps it). The
# file is git-ignored (.env.*) and never holds a secret.
ENV_FILE=.env.staging-wizard
# What only an install's own environment may hold. A job reads a repository
# secret or variable whenever its environment lacks one of that name, so at
# repository level each would stand in for an install that lacks its own.
readonly INSTALL_NAMES="CONVEX_DEPLOY_KEY CLOUDFLARE_API_TOKEN
  CLOUDFLARE_ACCOUNT_ID INSTALL_SETTINGS"
# How far back the run checks look, so another install's later runs never
# hide staging's.
readonly RECENT_RUNS=20
# How long the site checks wait for an answer.
readonly SITE_CHECK_TIMEOUT_S=20
readonly DNS_LABEL='^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'
STAGE_FUNCTIONS=(
  stage_vendor_accounts
  stage_staging_environment
  stage_convex_project
  stage_cloudflare_address
  stage_cloudflare_token
  stage_sentry_project
  stage_privacy_facts
  stage_sentry_token
  stage_security_contact
  stage_install_settings
  stage_names_in_place
  stage_first_time_setup
  stage_first_deploy
  stage_claim_staging
  stage_email_sending
  stage_sample_program
  stage_retire_production
  stage_enable_staging
)

run_wizard() {
  cd "$(dirname "$0")/.."
  require_tools
  REPO_URL=$(gh repo view --json url --jq .url)
  confirm "Set up staging in $(gh repo view --json nameWithOwner \
    --jq .nameWithOwner)?" || stop_wizard "Nothing was changed."
  TOTAL_STAGES=${#STAGE_FUNCTIONS[@]}
  banner "The vendor's accounts and the staging install"
  local stage_function
  for stage_function in "${STAGE_FUNCTIONS[@]}"; do
    "$stage_function"
    pause
  done
  finish
  if (( ${#SKIPPED[@]} )); then
    warn "Not finished: ${#SKIPPED[@]} item(s) above. Rerun the wizard after them."
  fi
  note "Next (docs/runbooks/installs.md): watch the first Deploy staging run,"
  note "re-measure the load test on Convex Cloud, and keep each install's"
  note "environment restricted to main."
}

# ── The stages, in order ──────────────────────────────────────────────────

stage_vendor_accounts() {
  stage "The vendor's accounts"
  say "Staging, and later the demo, run on one vendor organisation on Convex,"
  say "Cloudflare and Sentry. The vendor's owner creates each, so the owner"
  say "holds it, and invites the vendor's administrator."
  step "Convex: a team for the vendor; invite the administrator as Admin."
  open_url "https://dashboard.convex.dev"
  step "Cloudflare: an account for the vendor; invite the administrator as an Administrator."
  open_url "https://dash.cloudflare.com"
  step "Sentry: an organization for the vendor; invite the administrator as a Manager."
  warn "Sentry asks for the data region (US or EU) once; it never changes."
  open_url "https://sentry.io"
  verify "Convex: the owner holds the team, with the administrator as Admin" \
    confirm "Convex: does the owner hold the team, with the administrator as Admin?"
  verify "Cloudflare: the owner holds the account, with the administrator as Administrator" \
    confirm "Cloudflare: does the owner hold the account, with the administrator as Administrator?"
  verify "Sentry: the owner holds the organization, with the administrator as Manager" \
    confirm "Sentry: does the owner hold the organization, with the administrator as Manager?"
}

stage_staging_environment() {
  stage "GitHub: the staging environment"
  say "It holds staging's settings and secrets. Only main may deploy to it:"
  say "a run from another branch runs that branch's copy of the workflows."
  open_url "$REPO_URL/settings/environments/new"
  step "Name it staging, then Configure environment. If staging exists"
  say "  already, open it instead: GitHub creates one without a branch rule"
  say "  when a workflow names it."
  step "Deployment branches and tags: Selected branches and tags, then one"
  say "  rule, the branch main."
  note "Required reviewers would hold each staging deploy for an approval."
  pause "Press Enter once it is saved."
  verify "only main deploys to staging" deploys_only_from_main "$STAGING"
}

stage_convex_project() {
  stage "Convex: the staging project"
  open_url "https://dashboard.convex.dev"
  step "In the vendor team, create the project staging, on the free plan."
  step "Its Production deployment: Settings, URL & Deploy Key."
  step "Copy the Deployment URL: an address, not a secret."
  ask_valid STAGING_CONVEX_URL "Paste it (https://<name>.convex.cloud):" \
    '^https://[a-z0-9-]+(\.[a-z0-9-]+)?\.convex\.cloud$'
  step "Generate a production deploy key (prod:...). Don't paste it here: add"
  say "  it on GitHub as the staging environment secret CONVEX_DEPLOY_KEY."
  open_url "$REPO_URL/settings/environments"
  verify "staging holds the secret CONVEX_DEPLOY_KEY" \
    holds secret CONVEX_DEPLOY_KEY "$STAGING"
}

stage_cloudflare_address() {
  stage "Cloudflare: the workers.dev address"
  say "Until there is a product domain, staging lives at"
  say "<Worker name>.<subdomain>.workers.dev."
  open_url "https://dash.cloudflare.com"
  step "Workers & Pages: if Your subdomain is empty, choose one with Change."
  ask_valid STAGING_WORKERS_SUBDOMAIN "The subdomain, without .workers.dev:" \
    "$DNS_LABEL"
  ask_valid STAGING_WORKER_NAME "The Worker's name [$DEFAULT_WORKER_NAME]:" \
    "$DNS_LABEL" "$DEFAULT_WORKER_NAME"
  step "Workers & Pages, Account Details: copy the Account ID. Don't paste it"
  say "  here: add it as the staging environment secret CLOUDFLARE_ACCOUNT_ID."
  open_url "$REPO_URL/settings/environments"
  verify "staging holds the secret CLOUDFLARE_ACCOUNT_ID" \
    holds secret CLOUDFLARE_ACCOUNT_ID "$STAGING"
}

stage_cloudflare_token() {
  stage "Cloudflare: a token for deploys"
  open_url "https://dash.cloudflare.com"
  step "Manage Account, Account API Tokens (or My Profile, API Tokens):"
  say "  Create Token from the Edit Cloudflare Workers template."
  step "Limit Account Resources to the vendor account, then create it."
  note "An account token outlives any one person's access to the account."
  step "Don't paste it here: add it as the staging environment secret"
  say "  CLOUDFLARE_API_TOKEN."
  open_url "$REPO_URL/settings/environments"
  verify "staging holds the secret CLOUDFLARE_API_TOKEN" \
    holds secret CLOUDFLARE_API_TOKEN "$STAGING"
}

stage_sentry_project() {
  stage "Sentry: the vendor's project"
  say "One Sentry project receives every install's error reports."
  open_url "https://sentry.io"
  step "In the vendor organization, create one project for React."
  step "Project Settings, Security & Privacy: keep Data Scrubber on, and turn"
  say "  on Prevent Storing of IP Addresses."
  verify "Data Scrubber and Prevent Storing of IP Addresses are on" \
    confirm "Are both on?"
  step "Project Settings, Client Keys (DSN): copy the DSN. It is public: it"
  say "  only lets a browser send reports."
  ask_valid VENDOR_SENTRY_DSN "Paste the DSN:" \
    '^https://[0-9a-f]+@[a-z0-9.-]+/[0-9]+$'
  ask_valid VENDOR_SENTRY_ORG "The organization's slug:" '^[a-z0-9][a-z0-9_-]*$'
  ask_valid VENDOR_SENTRY_PROJECT "The project's slug:" '^[a-z0-9][a-z0-9_-]*$'
  save_vendor_variables VENDOR_SENTRY_DSN VENDOR_SENTRY_ORG \
    VENDOR_SENTRY_PROJECT
}

stage_privacy_facts() {
  stage "Sentry: retention and data region"
  say "Sentry sets how long it keeps errors by plan, not by project: 30 days"
  say "on Developer, 90 on Team and Business, another period on Enterprise."
  step "Note the retention your Sentry plan gives, and the organization's"
  say "  data region (US or EU)."
  step "In docs/error-reports.md, put them in place of <retention period> and"
  say "  <Sentry data region> in the two quoted drafts, note them in its facts"
  say "  list, and merge that to main."
  verify "the drafts on main name the retention and the region" \
    privacy_facts_filled
}

stage_sentry_token() {
  stage "Sentry: the source-map upload token"
  say "Deploys upload source maps to the vendor's Sentry only, so the source"
  say "never reaches a customer's account."
  open_url "https://sentry.io"
  step "Settings, Auth Tokens: create an organization token (scope org:ci)."
  step "Don't paste it here: add it as the repository secret"
  say "  VENDOR_SENTRY_AUTH_TOKEN, never on an environment."
  open_url "$REPO_URL/settings/secrets/actions/new"
  verify "the repository holds the secret VENDOR_SENTRY_AUTH_TOKEN" \
    holds secret VENDOR_SENTRY_AUTH_TOKEN
}

stage_security_contact() {
  stage "The vendor's security contact"
  say "Every install's security.txt lists it first: only the vendor can fix"
  say "the software."
  ask_valid VENDOR_SECURITY_CONTACT "The address, as mailto:<address>:" \
    '^mailto:[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+\.[A-Za-z]+$'
  save_vendor_variables VENDOR_SECURITY_CONTACT
}

stage_install_settings() {
  stage "Staging's install settings"
  say "Written from your answers, then checked by the overlay the deploy runs."
  local settings
  settings=$(staging_settings)
  printf '%s\n' "$settings" | sed 's/^/    /'
  verify "the deploy accepts these settings" settings_pass "$settings"
  save_install_settings "$settings"
  verify "staging's INSTALL_SETTINGS holds these settings" \
    holds_settings "$settings"
}

stage_names_in_place() {
  stage "Each name in its place"
  say "An environment's secret or variable overrides the repository's of the"
  say "same name, and a job reads the repository's where its environment has"
  say "none."
  step "No VENDOR_ name on staging: it would redirect staging's error reports"
  say "  or source maps."
  step "No install's secret, nor INSTALL_SETTINGS, at repository level: an"
  say "  install missing its own would deploy with it."
  step "No FIRST_ADMIN_PASSWORD on staging: an older setup used it, and"
  say "  nothing reads it now. Delete it if it is there."
  open_url "$REPO_URL/settings/secrets/actions"
  verify "staging holds no VENDOR_ name" holds_no_vendor_names "$STAGING"
  verify "the repository holds no install's secret or settings" \
    repository_holds_no_install_names
  verify "staging holds no FIRST_ADMIN_PASSWORD" \
    holds_no_old_admin_password "$STAGING"
}

stage_first_time_setup() {
  stage "First-time setup for staging"
  say "It readies staging's Convex deployment (sign-in keys and functions),"
  say "then opens first-administrator setup for 7 days with a setup code's"
  say "fingerprint. Staging claims like a customer's install: you make the"
  say "code, and claim staging with it once the site is up."
  if ran_green_for first-time-setup.yml "Set up $STAGING"; then
    say "It has already run green for staging."
    return 0
  fi
  step "Make a code on the setup-code page, opened from this clone. Keep the"
  say "  code to yourself, in a password manager: whoever holds it can claim"
  say "  staging. Never paste it here, on GitHub or in a chat."
  open_url "file://$PWD/docs/guide/setup-code.html"
  note "The fingerprint (sc1.…) is two hashes of the code: it opens setup but"
  note "cannot claim it. Use it for staging only."
  step "Run First-time setup from main: environment staging, the fingerprint"
  say "  as setup_code_fingerprint (never the code), and tick the"
  say "  empty-deployment box."
  warn "If it refuses the value as a setup code, delete that run (the run's"
  say "  menu, Delete workflow run), since its log shows the value, and make"
  say "  a new code."
  open_url "$REPO_URL/actions/workflows/first-time-setup.yml"
  pause "Press Enter once the run has finished."
  verify "First-time setup ran green for staging" \
    ran_green_for first-time-setup.yml "Set up $STAGING"
}

stage_first_deploy() {
  stage "The first staging deploy, by hand"
  if ran_green_for deploy-install.yml "Deploy $STAGING"; then
    say "A deploy by hand has already run green for staging."
  else
    run_first_deploy
  fi
  verify "$(site_url) serves staging's settings, with noindex" site_is_staging
  open_url "$(site_url)"
  verify "the site shows the staging label" \
    confirm "Does it show \"Staging · test data only\"?"
}

stage_claim_staging() {
  stage "Claim staging"
  say "Staging's first system administrator, a vendor staff member, claims"
  say "it at its setup page with the code from the setup-code page."
  if setup_claimed; then
    say "Staging is claimed already: setup is closed."
    return 0
  fi
  open_url "$(site_url)/setup"
  step "Enter the code, your name and email, and a password of 15 to 128"
  say "  characters. You become staging's first system administrator, and"
  say "  setup closes for good."
  note "Code lost, or 7 days gone? Make a new code and run First-time setup"
  note "again with its fingerprint: the old code stops working."
  pause "Press Enter once you are signed in."
  verify "staging is set up" setup_claimed
}

# The key goes from Resend straight into the app, as for a customer's
# install: the app seals it, and the deployment's RESEND_* variables are read
# only until a key is saved, for one release. Only a person can see the
# test's result, so a rerun keeps their earlier yes (never the key).
stage_email_sending() {
  stage "Email sending for staging"
  say "Staging sends alert email with the vendor's own Resend key, saved in"
  say "the app like a customer's."
  if [[ $(_existing STAGING_EMAIL_ACCEPTED || true) == yes ]]; then
    say "Email sending was confirmed on an earlier run."
    return 0
  fi
  local skipped=${#SKIPPED[@]}
  open_url "https://resend.com"
  step "In the vendor's Resend account, add a sending domain the vendor owns,"
  say "  add the DNS records Resend shows, and wait until it is verified."
  step "Create an API key with sending access. Don't paste it here: it goes"
  say "  into the app."
  open_url "$(site_url)"
  step "Sign in as staging's first administrator, then open"
  say "  Settings → System → Email sending. Choose Update…, enter the key and"
  say "  a sender address at the verified domain, then Save and send a test"
  say "  to me."
  verify "Email sending shows On with an accepted test" \
    confirm "Does Email sending show On, and Last test: accepted?"
  if (( ${#SKIPPED[@]} == skipped )); then
    write_env STAGING_EMAIL_ACCEPTED yes
  fi
  warn "Remove RESEND_API_KEY and RESEND_FROM from staging's Convex"
  say "  deployment if they are set (Settings, Environment Variables): once a"
  say "  key is saved in the app they are ignored, and they stop working after"
  say "  the next release."
  open_url "https://dashboard.convex.dev"
}

stage_sample_program() {
  stage "The sample program"
  say "Staging holds fictional data only: never a customer's records or backup."
  open_url "https://dashboard.convex.dev"
  step "staging, Production, Functions: run sampleProgram:seed with"
  say "  {\"email\": \"<the first administrator's email>\"}."
  note "A second run changes nothing (docs/sample-program.md)."
  open_url "$(site_url)"
  verify "staging shows the sample program" \
    confirm "Signed in as that administrator, do you see SAMPLE — Hope Aviation Training?"
}

stage_retire_production() {
  stage "Retire the production environment"
  say "Releases once went to one deployment through production. Nothing real"
  say "runs there, so it goes, with PRODUCTION_URL and VITE_SENTRY_DSN."
  if ! main_lacks_old_deploy; then
    warn "Not yet: main must first lose deploy.yml, which runs on production"
    say "  and would create it again. Rerun the wizard after that."
    SKIPPED+=("Retire the production environment")
    return 0
  fi
  if production_retired; then
    say "It is retired already."
    return 0
  fi
  warn "Keep the backups environment."
  if ! confirm "Delete production now? (No lists it as still to do.)"; then
    SKIPPED+=("Retire the production environment")
    return 0
  fi
  open_url "$REPO_URL/settings/environments"
  step "production: Delete environment. Then delete PRODUCTION_URL and"
  say "  VITE_SENTRY_DSN wherever else they are (Secrets and variables)."
  pause "Press Enter once they are deleted."
  verify "production, PRODUCTION_URL and VITE_SENTRY_DSN are gone" \
    production_retired
}

stage_enable_staging() {
  stage "Turn on staging deploys"
  say "Deploy staging runs only while the repository variable STAGING_ENABLED"
  say "is true. Then each green push to main deploys staging; false pauses it."
  if holds_value STAGING_ENABLED true; then
    say "It is on already."
    return 0
  fi
  if ! staging_ready; then
    SKIPPED+=("Turn on staging deploys, once the checks above pass")
    return 0
  fi
  say "Everything it relies on is in place."
  if confirm "Set STAGING_ENABLED to true?"; then
    set_variable STAGING_ENABLED true
  fi
  verify "the repository variable STAGING_ENABLED is true" \
    holds_value STAGING_ENABLED true
  warn "Never re-run an old Deploy staging run: it deploys nothing, and can"
  say "  cancel a newer run still waiting."
}

# ── Helpers and checks ────────────────────────────────────────────────────
# Every check reads GitHub or the site; none prints a secret's value.

require_tools() {
  local tool
  for tool in gh node curl; do
    command -v "$tool" >/dev/null 2>&1 || stop_wizard "This wizard needs $tool."
  done
  gh auth status >/dev/null 2>&1 ||
    stop_wizard "Sign in to GitHub first: gh auth login"
  [[ -d node_modules ]] || stop_wizard "Run npm ci in the repository first."
}

stop_wizard() {
  printf '%s\n' "$1" >&2
  exit 1
}

# verify WHAT COMMAND [ARGS...] runs a check until it passes, or until the
# person moves on, which lists WHAT as still to do at the end.
verify() {
  local what=$1
  shift
  until "$@"; do
    warn "Not yet: $what."
    if ! confirm "Check again? (No moves on and lists it as still to do.)"; then
      SKIPPED+=("$what")
      return 0
    fi
  done
  printf '  %s✓%s %s\n' "$GREEN" "$RESET" "$what"
}

# ask_valid KEY PROMPT PATTERN [DEFAULT] asks until the answer matches the
# extended regex PATTERN, then saves it to ENV_FILE.
ask_valid() {
  local key=$1 prompt=$2 pattern=$3 default=${4:-}
  while true; do
    ask "$key" "$prompt"
    if [[ -z ${!key} && -n $default ]]; then printf -v "$key" '%s' "$default"; fi
    if [[ ${!key} =~ $pattern ]]; then break; fi
    warn "That isn't the form the prompt asks for. Try again."
  done
  write_env "$key" "${!key}"
}

# save_vendor_variables NAME... sets each answer as a repository variable,
# after a yes, then checks what GitHub holds.
save_vendor_variables() {
  local name
  if confirm "Save $* as repository variables?"; then
    for name in "$@"; do set_variable "$name" "${!name}"; done
  fi
  for name in "$@"; do
    verify "the repository variable $name holds your answer" \
      holds_value "$name" "${!name}"
  done
}

# set_variable NAME VALUE [ENVIRONMENT] sets a variable at repository level,
# or on ENVIRONMENT. Unlike the library's set_var, it shows GitHub's refusal.
set_variable() {
  local where="the repository" status=0
  if [[ $# -gt 2 ]]; then
    where=$3
    gh variable set "$1" --env "$3" --body "$2" >/dev/null || status=$?
  else
    gh variable set "$1" --body "$2" >/dev/null || status=$?
  fi
  if (( status == 0 )); then
    printf '  %s✓ set%s GitHub variable %s on %s\n' "$GREEN" "$RESET" "$1" "$where"
  else
    warn "GitHub refused the variable $1 on $where, as it says above."
  fi
}

# names_of secret|variable [ENVIRONMENT] lists the names GitHub holds at
# repository level, or on ENVIRONMENT.
names_of() {
  if [[ $# -gt 1 ]]; then
    gh "$1" list --env "$2" --json name --jq '.[].name'
  else
    gh "$1" list --json name --jq '.[].name'
  fi
}

# holds secret|variable NAME [ENVIRONMENT]: GitHub holds NAME there.
holds() {
  local kind=$1 name=$2 names
  shift 2
  names=$(names_of "$kind" "$@") || return 1
  grep -qxF "$name" <<<"$names"
}

# lacks secret|variable NAME [ENVIRONMENT]: GitHub does not hold NAME there.
lacks() {
  local kind=$1 name=$2 names
  shift 2
  names=$(names_of "$kind" "$@") || return 1
  ! grep -qxF "$name" <<<"$names"
}

# holds_value NAME VALUE [ENVIRONMENT]: the variable NAME reads VALUE.
holds_value() {
  local name=$1 value=$2 stored
  shift 2
  if [[ $# -gt 0 ]]; then
    stored=$(gh variable get "$name" --env "$1" 2>/dev/null) || return 1
  else
    stored=$(gh variable get "$name" 2>/dev/null) || return 1
  fi
  [[ $stored == "$value" ]]
}

# deploys_only_from_main ENVIRONMENT: the environment's branch rule is
# exactly the branch main, the only guard on its secrets.
deploys_only_from_main() {
  local custom rules
  custom=$(gh api "repos/{owner}/{repo}/environments/$1" \
    --jq '.deployment_branch_policy.custom_branch_policies') || return 1
  [[ $custom == true ]] || return 1
  rules=$(gh api "repos/{owner}/{repo}/environments/$1/deployment-branch-policies" \
    --jq '[.branch_policies[] | "\(.type // "branch"):\(.name)"] | join(" ")') ||
    return 1
  [[ $rules == "branch:main" ]]
}

# holds_no_vendor_names ENVIRONMENT: one of the same name would override the
# repository's VENDOR_ value for that install alone.
holds_no_vendor_names() {
  local secrets variables
  secrets=$(names_of secret "$1") || return 1
  variables=$(names_of variable "$1") || return 1
  ! grep -q '^VENDOR_' <<<"$secrets"$'\n'"$variables"
}

repository_holds_no_install_names() {
  local names name
  names=$(names_of secret) || return 1
  names+=$'\n'$(names_of variable) || return 1
  for name in $INSTALL_NAMES; do
    if grep -qxF "$name" <<<"$names"; then return 1; fi
  done
  return 0
}

# staging_ready: everything Deploy staging relies on, checked again just
# before it is turned on, as a rerun may have skipped any of it. Names each
# check that fails.
staging_ready() {
  local ready=0
  ready_check "only main deploys to staging" \
    deploys_only_from_main "$STAGING" || ready=1
  ready_check "staging holds its three secrets" \
    holds_install_secrets "$STAGING" || ready=1
  ready_check "staging holds INSTALL_SETTINGS" \
    holds variable INSTALL_SETTINGS "$STAGING" || ready=1
  ready_check "staging holds no VENDOR_ name" \
    holds_no_vendor_names "$STAGING" || ready=1
  ready_check "staging holds no FIRST_ADMIN_PASSWORD" \
    holds_no_old_admin_password "$STAGING" || ready=1
  ready_check "staging is set up" setup_claimed || ready=1
  ready_check "the repository holds no install's secret or settings" \
    repository_holds_no_install_names || ready=1
  ready_check "First-time setup ran green for staging" \
    ran_green_for first-time-setup.yml "Set up $STAGING" || ready=1
  ready_check "a deploy by hand for staging ran green" \
    ran_green_for deploy-install.yml "Deploy $STAGING" || ready=1
  return "$ready"
}

ready_check() {
  local what=$1
  shift
  if "$@" >/dev/null 2>&1; then return 0; fi
  warn "Not ready: $what."
  return 1
}

# holds_no_old_admin_password ENVIRONMENT: no FIRST_ADMIN_PASSWORD is left
# from the setup before setup codes. Nothing reads it, so it would only keep
# an administrator's first password on GitHub.
holds_no_old_admin_password() {
  lacks secret FIRST_ADMIN_PASSWORD "$1"
}

holds_install_secrets() {
  holds secret CONVEX_DEPLOY_KEY "$1" &&
    holds secret CLOUDFLARE_API_TOKEN "$1" &&
    holds secret CLOUDFLARE_ACCOUNT_ID "$1"
}


# ran_green_for WORKFLOW JOB: among WORKFLOW's newest green runs on main, one
# has a green job named JOB ("Set up staging", "Deploy staging"): a later run
# for another install never hides staging's.
ran_green_for() {
  local ids id jobs
  ids=$(gh run list --workflow "$1" --branch main --status success \
    --limit "$RECENT_RUNS" --json databaseId --jq '.[].databaseId') || return 1
  for id in $ids; do
    jobs=$(gh run view "$id" --json jobs \
      --jq '.jobs[] | select(.conclusion == "success") | .name') || return 1
    if grep -qxF "$2" <<<"$jobs"; then return 0; fi
  done
  return 1
}

# privacy_facts_filled: no quoted draft line in main's docs/error-reports.md
# still holds either placeholder. Its facts list goes on naming them.
privacy_facts_filled() {
  local text quoted
  git fetch -q origin main 2>/dev/null || return 1
  text=$(git show origin/main:docs/error-reports.md) || return 1
  quoted=$(grep '^>' <<<"$text" || true)
  ! grep -qF -e '<retention period>' -e '<Sentry data region>' <<<"$quoted"
}

# The staging install's settings (docs/runbooks/installs.md): the vendor's
# Convex project, a workers.dev address, the demo offered, and only the
# vendor's security contact.
staging_settings() {
  node -e '
    const [convexUrl, workerName, subdomain, contact] = process.argv.slice(1);
    const settings = {
      schemaVersion: 1,
      convexUrl,
      demo: "offered",
      environment: "staging",
      workerName,
      host: `${workerName}.${subdomain}.workers.dev`,
      securityContacts: [contact],
    };
    console.log(JSON.stringify(settings, null, 2));
  ' "$STAGING_CONVEX_URL" "$STAGING_WORKER_NAME" "$STAGING_WORKERS_SUBDOMAIN" \
    "$VENDOR_SECURITY_CONTACT"
}

# save_install_settings SETTINGS saves them on staging after a yes. Over
# settings staging already holds, it first shows each field that would change,
# and stops at a change of backend or address: on a live install that is a
# new install, or the three-deploy change (docs/runbooks/installs.md).
save_install_settings() {
  local stored change=0
  if lacks variable INSTALL_SETTINGS "$STAGING"; then
    offer_settings "$1"
    return 0
  fi
  stored=$(gh variable get INSTALL_SETTINGS --env "$STAGING") ||
    stop_wizard "Could not read staging's INSTALL_SETTINGS; nothing was saved."
  say "Compared with the settings staging holds:"
  settings_change "$stored" "$1" || change=$?
  case $change in
    0) say "  Nothing differs: staging already holds these settings." ;;
    1) offer_settings "$1" ;;
    *) refuse_settings_change ;;
  esac
}

offer_settings() {
  if confirm "Save them as INSTALL_SETTINGS on the staging environment?"; then
    set_variable INSTALL_SETTINGS "$1" "$STAGING"
  fi
}

refuse_settings_change() {
  warn "Nothing was saved: these answers move staging to another backend or"
  say "  address. Another Convex deployment is a new install, and a new address"
  say "  takes three deploys: docs/runbooks/installs.md,"
  say "  \"Change an install's backend address\". To finish set-up, run the"
  say "  wizard again with the answers staging holds. If staging was never"
  say "  deployed, delete its INSTALL_SETTINGS first."
  exit 1
}

# settings_change STORED NEW prints each top-level field whose value differs
# (settings hold no secret). It exits 0 when none does, 1 when only fields a
# deploy may change do, and 2 when one moves the install to another backend
# or address, or STORED is not a JSON object.
settings_change() {
  node -e '
    const MOVES = ["convexUrl", "convexSiteUrl", "additionalConvexDeployments",
      "workerName", "host"];
    const [storedText, nextText] = process.argv.slice(1);
    const next = JSON.parse(nextText);
    let stored;
    try { stored = JSON.parse(storedText); } catch { stored = null; }
    if (stored === null || typeof stored !== "object" || Array.isArray(stored)) {
      console.log("    The settings staging holds are not a JSON object.");
      process.exit(2);
    }
    let change = 0;
    for (const key of new Set([...Object.keys(stored), ...Object.keys(next)])) {
      const was = JSON.stringify(stored[key]) ?? "(none)";
      const now = JSON.stringify(next[key]) ?? "(none)";
      if (was === now) continue;
      console.log(`    ${key}: ${was} -> ${now}`);
      change = Math.max(change, MOVES.includes(key) ? 2 : 1);
    }
    process.exit(change);
  ' "$1" "$2"
}

# holds_settings SETTINGS: staging's INSTALL_SETTINGS has the same fields and
# values, in any order.
holds_settings() {
  local stored
  stored=$(gh variable get INSTALL_SETTINGS --env "$STAGING" 2>/dev/null) ||
    return 1
  settings_change "$stored" "$1" >/dev/null
}

# settings_pass SETTINGS: the deploy's overlay accepts them with the vendor's
# contact and DSN, and prints the addresses it read.
settings_pass() {
  printf '%s' "$1" | node scripts/install-overlay.mjs --check --kind vendor \
    --vendor-contact "$VENDOR_SECURITY_CONTACT" \
    --sentry-dsn "$VENDOR_SENTRY_DSN" --settings-file - 2>&1 |
    sed 's/^/    /'
}

site_url() {
  printf 'https://%s.%s.workers.dev' "$STAGING_WORKER_NAME" \
    "$STAGING_WORKERS_SUBDOMAIN"
}

# site_is_staging: the site's config names staging's backend and
# environment, and its pages carry noindex.
site_is_staging() {
  local site config headers
  site=$(site_url)
  config=$(curl -fsS --max-time "$SITE_CHECK_TIMEOUT_S" -H 'Sec-Fetch-Mode: cors' \
    "$site/config.json") || return 1
  node -e '
    const [text, convexUrl] = process.argv.slice(1);
    let config;
    try { config = JSON.parse(text); } catch { process.exit(1); }
    const staging = config.environment === "staging";
    process.exit(staging && config.convexUrl === convexUrl ? 0 : 1);
  ' "$config" "$STAGING_CONVEX_URL" || return 1
  headers=$(curl -fsS --max-time "$SITE_CHECK_TIMEOUT_S" -D - -o /dev/null "$site/") || return 1
  grep -qi '^x-robots-tag: noindex' <<<"$headers"
}

# setup_claimed: staging's deployment answers setupCode:status with "ready",
# so it has its first administrator and setup is closed.
setup_claimed() {
  local answer
  answer=$(curl -fsS --max-time "$SITE_CHECK_TIMEOUT_S" \
    -H 'Content-Type: application/json' \
    -d '{"path":"setupCode:status","args":{},"format":"json"}' \
    "$STAGING_CONVEX_URL/api/query") || return 1
  node -e '
    let answer;
    try { answer = JSON.parse(process.argv[1]); } catch { process.exit(1); }
    process.exit(answer?.status === "success" && answer.value === "ready" ? 0 : 1);
  ' "$answer"
}

run_first_deploy() {
  say "Deploy staging stays off until the last stage, so the first deploy is"
  say "Deploy an install, run by hand. CI must have passed for main's newest"
  say "commit."
  open_url "$REPO_URL/actions/workflows/deploy-install.yml"
  step "Run workflow: branch main, environment staging, both boxes unticked."
  pause "Press Enter once the run has finished."
  verify "a deploy by hand ran green for staging" \
    ran_green_for deploy-install.yml "Deploy $STAGING"
}


# main_lacks_old_deploy: origin/main no longer has deploy.yml, the old
# single-deployment workflow.
main_lacks_old_deploy() {
  git fetch -q origin main 2>/dev/null || return 1
  ! git cat-file -e origin/main:.github/workflows/deploy.yml 2>/dev/null
}

# production_retired: the old single-deployment environment and its two
# names are gone.
production_retired() {
  local environments variables secrets
  environments=$(gh api 'repos/{owner}/{repo}/environments?per_page=100' \
    --jq '.environments[].name') || return 1
  variables=$(names_of variable) || return 1
  secrets=$(names_of secret) || return 1
  ! grep -qxF production <<<"$environments" &&
    ! grep -qxE 'PRODUCTION_URL|VITE_SENTRY_DSN' <<<"$variables"$'\n'"$secrets"
}

run_wizard "$@"; exit
