data "aws_caller_identity" "current" {}

resource "aws_sns_topic" "cost_alerts" {
  name = "${var.app_name}-dollar-cost-alerts"

  tags = {
    Project   = var.app_name
    ManagedBy = "OpenTofu"
  }
}

resource "aws_sns_topic_policy" "cost_alerts" {
  arn = aws_sns_topic.cost_alerts.arn

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "AWSBudgetsPublish"
        Effect = "Allow"
        Principal = {
          Service = "budgets.amazonaws.com"
        }
        Action   = "SNS:Publish"
        Resource = aws_sns_topic.cost_alerts.arn
        Condition = {
          StringEquals = {
            "aws:SourceAccount" = data.aws_caller_identity.current.account_id
          }
        }
      }
    ]
  })
}

resource "aws_sns_topic_subscription" "email" {
  count     = var.alert_email != "" ? 1 : 0
  topic_arn = aws_sns_topic.cost_alerts.arn
  protocol  = "email"
  endpoint  = var.alert_email
}

# Uses the 2nd FREE AWS Budget slot ($0.00/month) filtered to project services
# Limit = $10.00 USD -> 10%, 20%, ..., 100% triggers a notification at EVERY $1.00 USD!
resource "aws_budgets_budget" "dollar_tracker" {
  name              = "${var.app_name}-monthly-tracker"
  budget_type       = "COST"
  limit_amount      = var.monthly_budget_usd
  limit_unit        = "USD"
  time_unit         = "MONTHLY"
  time_period_start = var.budget_start

  cost_filter {
    name = "Service"
    values = [
      "Amazon Polly",
      "AWS Amplify",
      "Amazon Simple Storage Service",
      "Amazon CloudFront",
    ]
  }

  dynamic "notification" {
    for_each = toset(["10", "20", "30", "40", "50", "60", "70", "80", "90", "100"])
    content {
      comparison_operator       = "GREATER_THAN"
      threshold                 = tonumber(notification.value)
      threshold_type            = "PERCENTAGE"
      notification_type         = "ACTUAL"
      subscriber_sns_topic_arns = [aws_sns_topic.cost_alerts.arn]
      subscriber_email_addresses = var.alert_email != "" ? [var.alert_email] : []
    }
  }
}

# Keeps existing state when upgrading from the old resource name (no budget re-create).
moved {
  from = aws_budgets_budget.siervo_dollar_tracker
  to   = aws_budgets_budget.dollar_tracker
}
