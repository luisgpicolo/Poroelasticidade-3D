# Poroelasticidade-3D — Route 53 DNS
# A and AAAA records aliased to CloudFront

# ============================================================
# HOSTED ZONE (data source — assumes domain already exists)
# ============================================================
data "aws_route53_zone" "main" {
  name         = var.domain_name
  private_zone = false
}

# ============================================================
# DNS RECORDS
# ============================================================

# A record (IPv4) → CloudFront
resource "aws_route53_record" "a" {
  zone_id = data.aws_route53_zone.main.zone_id
  name    = var.domain_name
  type    = "A"

  alias {
    name                   = aws_cloudfront_distribution.main.domain_name
    zone_id                = aws_cloudfront_distribution.main.hosted_zone_id
    evaluate_target_health = false
  }
}

# AAAA record (IPv6) → CloudFront
resource "aws_route53_record" "aaaa" {
  zone_id = data.aws_route53_zone.main.zone_id
  name    = var.domain_name
  type    = "AAAA"

  alias {
    name                   = aws_cloudfront_distribution.main.domain_name
    zone_id                = aws_cloudfront_distribution.main.hosted_zone_id
    evaluate_target_health = false
  }
}
