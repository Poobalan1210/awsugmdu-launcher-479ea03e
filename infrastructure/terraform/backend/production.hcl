# terraform init -backend-config=backend/production.hcl
bucket         = "awsug-terraform-state-333105300941"
key            = "awsug-infrastructure/terraform.tfstate"
region         = "us-east-1"
dynamodb_table = "awsug-terraform-lock"
encrypt        = true
