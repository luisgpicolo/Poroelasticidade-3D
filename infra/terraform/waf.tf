# Poroelasticidade-3D — WAF (Web Application Firewall)
# WebACL attached to CloudFront with managed rules and rate limiting

# ============================================================
# WAF WEB ACL
# ============================================================
resource "aws_wafv2_web_acl" "main" {
  name        = "poro3d-${var.environment}-waf"
  description = "WAF for Poroelasticidade-3D ${var.environment}"
  scope       = "CLOUDFRONT"

  # Must be in us-east-1 for CloudFront — handled by provider alias
  provider = aws.us_east_1

  default_action {
    allow {}
  }

  # --- AWS Managed Rule: Common Rule Set ---
  rule {
    name     = "aws-common-rules"
    priority = 10

    override_action {
      none {}
    }

    statement {
      managed_rule_group_statement {
        name        = "AWSManagedRulesCommonRuleSet"
        vendor_name = "AWS"
      }
    }

    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "poro3d-${var.environment}-common-rules"
      sampled_requests_enabled   = true
    }
  }

  # --- AWS Managed Rule: Known Bad Inputs ---
  rule {
    name     = "aws-known-bad-inputs"
    priority = 20

    override_action {
      none {}
    }

    statement {
      managed_rule_group_statement {
        name        = "AWSManagedRulesKnownBadInputsRuleSet"
        vendor_name = "AWS"
      }
    }

    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "poro3d-${var.environment}-known-bad-inputs"
      sampled_requests_enabled   = true
    }
  }

  # --- AWS Managed Rule: SQL Injection ---
  rule {
    name     = "aws-sqli-rules"
    priority = 30

    override_action {
      none {}
    }

    statement {
      managed_rule_group_statement {
        name        = "AWSManagedRulesSQLiRuleSet"
        vendor_name = "AWS"
      }
    }

    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "poro3d-${var.environment}-sqli-rules"
      sampled_requests_enabled   = true
    }
  }

  # --- Rate Limiting: 2000 requests per 5 minutes per IP ---
  rule {
    name     = "rate-limit"
    priority = 40

    action {
      block {}
    }

    statement {
      rate_based_statement {
        limit              = 2000
        aggregate_key_type = "IP"
      }
    }

    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "poro3d-${var.environment}-rate-limit"
      sampled_requests_enabled   = true
    }
  }

  # --- Custom Rule: Block suspicious headers ---
  rule {
    name     = "block-suspicious-headers"
    priority = 50

    action {
      block {}
    }

    statement {
      or_statement {
        statement {
          byte_match_statement {
            search_string         = "sqlmap"
            field_to_match {
              single_header {
                name = "user-agent"
              }
            }
            text_transformation {
              priority = 0
              type     = "LOWERCASE"
            }
            positional_constraint = "CONTAINS"
          }
        }

        statement {
          byte_match_statement {
            search_string         = "nikto"
            field_to_match {
              single_header {
                name = "user-agent"
              }
            }
            text_transformation {
              priority = 0
              type     = "LOWERCASE"
            }
            positional_constraint = "CONTAINS"
          }
        }

        statement {
          byte_match_statement {
            search_string         = "nmap"
            field_to_match {
              single_header {
                name = "user-agent"
              }
            }
            text_transformation {
              priority = 0
              type     = "LOWERCASE"
            }
            positional_constraint = "CONTAINS"
          }
        }

        statement {
          byte_match_statement {
            search_string         = "masscan"
            field_to_match {
              single_header {
                name = "user-agent"
              }
            }
            text_transformation {
              priority = 0
              type     = "LOWERCASE"
            }
            positional_constraint = "CONTAINS"
          }
        }
      }
    }

    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "poro3d-${var.environment}-suspicious-headers"
      sampled_requests_enabled   = true
    }
  }

  visibility_config {
    cloudwatch_metrics_enabled = true
    metric_name                = "poro3d-${var.environment}-waf"
    sampled_requests_enabled   = true
  }

  tags = {
    Name = "poro3d-${var.environment}-waf"
  }
}
