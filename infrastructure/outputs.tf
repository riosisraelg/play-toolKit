output "amplify_app_id" {
  description = "AWS Amplify App ID"
  value       = aws_amplify_app.this.id
}

output "amplify_default_domain" {
  description = "AWS Amplify default domain"
  value       = aws_amplify_app.this.default_domain
}

output "production_url" {
  description = "Live production URL on AWS Amplify"
  value       = "https://${aws_amplify_branch.main.branch_name}.${aws_amplify_app.this.default_domain}"
}

output "budget_name" {
  description = "AWS Budget name polled for $0.00 by local cost monitor daemon"
  value       = aws_budgets_budget.dollar_tracker.name
}

output "cost_alerts_sns_topic_arn" {
  description = "SNS Topic ARN receiving $1.00 USD step alerts from AWS Budgets"
  value       = aws_sns_topic.cost_alerts.arn
}
