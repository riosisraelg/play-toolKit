# Copy to <name>.tfvars (git-ignored) and fill with your real values:
#   cp infrastructure/example.tfvars content/infra/prod.tfvars
#   tofu -chdir=infrastructure apply -var-file=../content/infra/prod.tfvars
aws_profile        = "default"
aws_region         = "us-east-1"
app_name           = "my-play"
branch_name        = "main"
monthly_budget_usd = "10.0"
alert_email        = "" # you@example.com
budget_start       = "2026-11-01_00:00"
