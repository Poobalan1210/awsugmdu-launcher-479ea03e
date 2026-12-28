#!/bin/bash
# ─────────────────────────────────────────────────────────────────────────────
# Run once per AWS account: creates the S3 bucket and lock table that hold
# Terraform's state, then moves the state file from this folder into them.
#
#   scripts/bootstrap-state.sh                production (backend/production.hcl)
#   scripts/bootstrap-state.sh staging        backend/staging.hcl
#
# The local terraform.tfstate is left where it is, as a backup. Once a plan
# shows what you expect, delete it and the other *.tfstate* files yourself:
# they hold secrets.
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail
cd "$(dirname "$0")/.."
export AWS_PAGER=""
ENVIRONMENT="${1:-production}"
BACKEND="backend/$ENVIRONMENT.hcl"
# Each environment keeps its own Terraform folder, so staging can never be
# pointed at production's state.
[ "$ENVIRONMENT" = production ] || export TF_DATA_DIR=".terraform-$ENVIRONMENT"
[ -f "$BACKEND" ] || { echo "✗ $BACKEND does not exist."; exit 1; }
setting() { sed -n "s/^$1 *= *\"\\(.*\\)\"/\\1/p" "$BACKEND"; }
BUCKET="$(setting bucket)"; TABLE="$(setting dynamodb_table)"; REGION="$(setting region)"
ACCOUNT="$(aws sts get-caller-identity --query Account --output text)"

case "$BUCKET" in *"$ACCOUNT") ;; *) echo "✗ You are signed in to account $ACCOUNT, but $BACKEND names $BUCKET."; exit 1 ;; esac
echo "This creates the bucket $BUCKET and the table $TABLE in account $ACCOUNT ($REGION)."
read -rp "Go ahead? (yes/no): " reply
[ "$reply" = yes ] || exit 0

if ! aws s3api head-bucket --bucket "$BUCKET" 2>/dev/null; then
  if [ "$REGION" = us-east-1 ]; then aws s3api create-bucket --bucket "$BUCKET" --region "$REGION" >/dev/null
  else aws s3api create-bucket --bucket "$BUCKET" --region "$REGION" --create-bucket-configuration LocationConstraint="$REGION" >/dev/null; fi
fi
aws s3api put-public-access-block --bucket "$BUCKET" --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
aws s3api put-bucket-versioning --bucket "$BUCKET" --versioning-configuration Status=Enabled
aws s3api put-bucket-encryption --bucket "$BUCKET" --server-side-encryption-configuration '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'
if ! aws dynamodb describe-table --table-name "$TABLE" --region "$REGION" >/dev/null 2>&1; then
  aws dynamodb create-table --table-name "$TABLE" --region "$REGION" --billing-mode PAY_PER_REQUEST \
    --attribute-definitions AttributeName=LockID,AttributeType=S --key-schema AttributeName=LockID,KeyType=HASH >/dev/null
  aws dynamodb wait table-exists --table-name "$TABLE" --region "$REGION"
fi

if [ "$ENVIRONMENT" = production ] && [ -s terraform.tfstate ]; then
  echo "→ Moving the state. Terraform asks before it copies."
  terraform init -migrate-state -backend-config="$BACKEND"
else
  terraform init -reconfigure -backend-config="$BACKEND"
fi
echo "✓ Done. Check it with ./deploy.sh --plan-only --env $ENVIRONMENT"
