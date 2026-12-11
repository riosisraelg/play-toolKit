variable "aws_profile" {
  description = "AWS CLI profile used to provision and publish to Amplify"
  type        = string
  default     = "default"
}

variable "aws_region" {
  description = "AWS region for the Amplify application"
  type        = string
  default     = "us-east-1"
}

variable "app_name" {
  description = "Name of the AWS Amplify application"
  type        = string
  default     = "play-toolkit"
}

variable "branch_name" {
  description = "Production branch name for Amplify hosting"
  type        = string
  default     = "main"
}

variable "monthly_budget_usd" {
  description = "Monthly AWS Budget limit in USD (10% steps = $1.00 notifications when set to 10)"
  type        = string
  default     = "10.0"
}

variable "alert_email" {
  description = "Optional email address to receive AWS Budget $1 step notifications via SNS/Budgets. Set it in your private tfvars, never in git."
  type        = string
  default     = ""
}

variable "budget_start" {
  description = "First day the monthly budget tracks (format YYYY-MM-DD_HH:MM)"
  type        = string
  default     = "2026-11-01_00:00"
}
