# Free backend hosting assessment — 8 September 2026

Requirements: no credit card, no paid subscription, no existing Azure for Students access, and a backend independent of the desktop. This assessment does not provision accounts or deploy services.

## Finding

No reviewed provider is a verified match for the complete, continuously available FEniCSx stack under these constraints. A free lightweight web API is different from sustained numerical computation with a worker, queue, database and retained results. Do not advertise the analytical browser model as cloud 3D FEM.

The existing local Docker engine reports linux/amd64, 4 CPUs and 15.56 GiB available RAM. These are host resources, not measured minimum requirements. Existing API and worker images occupy about 2.66 GB and 6.17 GB in Docker's image listing; image storage is not runtime memory. A representative simulation memory benchmark remains necessary before choosing an instance size.

## Candidates and exclusions

| Provider | Current evidence | Fit for this project |
| --- | --- | --- |
| Render Free | Documentation explicitly supports accounts without a payment method. Web services sleep after 15 minutes idle, restart on demand, and share 750 free hours/month. Free Postgres expires after 30 days; free Key Value loses state on restart. Background workers are outside the listed free service types. | Candidate for a limited API demonstration, not the current full persistent FEM stack or guaranteed continuous availability. |
| Northflank Sandbox | Pricing advertises two always-on free services, one database and two jobs. A provider blog says no card is needed to start; current pricing does not state an exact free RAM/CPU allocation. Billing docs explicitly say Sandbox should not be used for production. Actual account verification requirements were not tested. | Unverified candidate only. Confirm no-card deployment and actual free resource limits before any recommendation or migration. |
| Hugging Face Spaces | Current docs require a paid plan to create Docker Spaces even though CPU Basic itself has no hourly charge. | Excluded under the no-subscription constraint. Free static/ZeroGPU exceptions are not a Docker-hosted FEniCSx backend. |
| Modal | Billing documentation requires a payment method to use Modal, despite recurring Starter credits. | Excluded: card/payment method requirement. |
| Koyeb / Oracle Cloud | Card verification required. | Excluded by the user's requirement. |
| Azure for Students | No card, but verified eligible academic access is required and the user has no access. Credits are finite. | Not currently available to this user. |
| ClawCloud Run | Official 2026 discontinuation notice supersedes older indexed free-tier offers. | Excluded: discontinued service. |

## Practical decision

Keep improving and validating the local stack while preserving the existing online analytical mode. For a full cloud FEM service, the remaining paths are a verified no-card grant/sponsor or a provider whose actual free resources can be demonstrated to support the workload. Do not use anti-sleep pings, repeated trial accounts, or a desktop tunnel as a claim that the desktop dependency has been removed.

Northflank is the closest always-on candidate found, but it is not a confirmed solution. Render is a documented no-payment-method option with explicit operational limitations. No provider credentials, billing settings or production frontend endpoints were changed.

## Official sources

- [Render free service limits](https://render.com/docs/free)
- [Northflank pricing](https://northflank.com/pricing)
- [Northflank Sandbox scope](https://northflank.com/docs/v1/application/billing/pricing-on-northflank)
- [Northflank signup claim](https://northflank.com/blog/how-to-deploy-vibe-coded-v0-apps-to-production)
- [Hugging Face Spaces current creation rules](https://huggingface.co/docs/hub/spaces-overview)
- [Modal billing requirements](https://modal.com/docs/guide/billing)
- [Koyeb billing FAQ](https://www.koyeb.com/docs/faqs/pricing)
- [Oracle Free Tier requirements](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier.htm)
- [Azure for Students eligibility](https://learn.microsoft.com/en-us/azure/education-hub/about-azure-for-students)
- [ClawCloud Run discontinuation announcement](https://question.run.claw.cloud/questions/10010000000003261)
