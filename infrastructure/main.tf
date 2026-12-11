locals {
  out_dir = "${path.module}/../out"
  out_files = fileset(local.out_dir, "**")
  build_hash = sha256(join(",", [
    for f in sort(tolist(local.out_files)) : "${f}:${filesha256("${local.out_dir}/${f}")}"
  ]))
}

resource "aws_amplify_app" "this" {
  name       = var.app_name
  platform   = "WEB"
  build_spec = file("${path.module}/../amplify.yml")

  custom_rule {
    source = "</^[^.]+$|\\.(?!(css|gif|ico|jpg|jpeg|js|png|txt|svg|woff|woff2|ttf|map|json|md|webp|webmanifest|mp3|ogg|wav)$)([^.]+$)/>"
    target = "/index.html"
    status = "200"
  }

  tags = {
    Project   = var.app_name
    ManagedBy = "OpenTofu"
  }
}

resource "aws_amplify_branch" "main" {
  app_id      = aws_amplify_app.this.id
  branch_name = var.branch_name
  stage       = "PRODUCTION"
  framework   = "Next.js - SSG"

  enable_auto_build = true
}

resource "terraform_data" "deploy_static_export" {
  depends_on = [aws_amplify_branch.main]

  triggers_replace = [
    aws_amplify_app.this.id,
    aws_amplify_branch.main.branch_name,
    local.build_hash,
  ]

  provisioner "local-exec" {
    command = "bash '${path.module}/deploy.sh' '${aws_amplify_app.this.id}' '${aws_amplify_branch.main.branch_name}' '${var.aws_profile}' '${var.aws_region}'"
  }
}
