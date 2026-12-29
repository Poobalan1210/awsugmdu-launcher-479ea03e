#!/bin/bash
# ─────────────────────────────────────────────────────────────────────────────
# Deploys the API from this computer. GitHub Actions does the same after an
# approval (.github/workflows/deploy.yml); prefer that.
#
#   ./deploy.sh                          plan, ask, then apply
#   ./deploy.sh --plan-only              show what would change
#   ./deploy.sh --env staging            use backend/staging.hcl and staging.tfvars
#
# To undo a release, use ./rollback.sh. Terraform's state is versioned in S3,
# so there are no local copies to keep.
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail
cd "$(dirname "$0")"

ENVIRONMENT=production
PLAN_ONLY=false
while [ $# -gt 0 ]; do
  case "$1" in
    --plan-only) PLAN_ONLY=true ;;
    --env) ENVIRONMENT="${2:?--env needs a name}"; shift ;;
    *) echo "Unknown option: $1"; exit 2 ;;
  esac
  shift
done
BACKEND="backend/$ENVIRONMENT.hcl"
VARS="$ENVIRONMENT.tfvars"
[ "$ENVIRONMENT" = production ] && VARS=terraform.tfvars

# Each environment keeps its own Terraform folder, so staging can never be
# pointed at production's state.
[ "$ENVIRONMENT" = production ] || export TF_DATA_DIR=".terraform-$ENVIRONMENT"

[ -f "$BACKEND" ] || { echo "✗ $BACKEND does not exist."; exit 1; }
[ -f "$VARS" ] || { echo "✗ $VARS does not exist. Copy terraform.tfvars.example and fill it in."; exit 1; }
# Staging shares production's AWS account, so the two may never share a name.
if [ "$ENVIRONMENT" != production ] && ! grep -Eq "^project_name *= *\"awsug-$ENVIRONMENT\"" "$VARS"; then
  echo "✗ $VARS must set project_name = \"awsug-$ENVIRONMENT\"."
  exit 1
fi
# Terraform reads terraform.tfvars for every environment. Anything set there and
# not here would hand production's tokens to this one.
if [ "$ENVIRONMENT" != production ] && [ -f terraform.tfvars ]; then
  for name in $(sed -nE 's/^([a-z_]+) *=.*/\1/p' terraform.tfvars); do
    grep -Eq "^$name *=" "$VARS" || { echo "✗ $VARS must set $name too, or it gets production's value."; exit 1; }
  done
fi

# The state used to be a file here. Starting on an empty S3 state instead would
# plan to create everything a second time.
if [ "$ENVIRONMENT" = production ] && [ -s terraform.tfstate ] && ! grep -q '"type": "s3"' .terraform/terraform.tfstate 2>/dev/null; then
  echo "✗ Terraform's state is still in this folder. Run scripts/bootstrap-state.sh first."
  exit 1
fi

echo "→ Preparing the functions"
node lambda/sync-shared.js
# The agents a circle can use, from circle-digest, for circles-crud to check against.
node -e '
  const log = console.log; console.log = () => {};
  const ids = Object.keys(require("./lambda/circle-digest/agents").AGENTS);
  console.log = log;
  if (!ids.length) throw new Error("no agents found");
  require("fs").writeFileSync("lambda/circles-crud/agent-types.generated.json", JSON.stringify(ids) + "\n");
'
# The only function with a package of its own; the rest use what Lambda provides.
(cd lambda/hackathons-crud && npm ci --omit=dev --silent --no-audit --no-fund)

echo "→ Running the tests"
(cd lambda && npm test --silent)

echo "→ Planning"
# Not -reconfigure: that would forget where the state is.
terraform init -input=false -backend-config="$BACKEND" >/dev/null
terraform validate >/dev/null
trap 'rm -f tfplan' EXIT
terraform plan -input=false -var-file="$VARS" -out=tfplan
# Losing one of these loses members' data, so it is never part of a normal deploy.
if terraform show -json tfplan | node scripts/plan-summary.cjs --refuse-data-loss >/dev/null; then :; else
  echo "✗ This plan would delete or replace a table, bucket or the sign-in pool. Not applying."
  exit 1
fi
$PLAN_ONLY && exit 0

read -rp "Apply these changes to $ENVIRONMENT? (yes/no): " reply
[ "$reply" = yes ] || { echo "Nothing was changed."; exit 0; }
terraform apply -input=false tfplan
echo "✓ Deployed. If something is wrong: ./rollback.sh"
