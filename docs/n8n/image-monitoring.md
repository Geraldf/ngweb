# Monthly image monitoring (n8n + SerpApi Google Lens)

[`image-monitoring.workflow.json`](image-monitoring.workflow.json) is an n8n workflow that looks for copies of the website photos on other sites. It runs on the 1st of every month at 08:00 (Europe/Berlin).

1. **Einstellungen** sets the site URL, how many photos to check (`maxImages`, default 15), who gets the report, and the domains to ignore (the website and its own Facebook and Instagram pages).
2. **Galerie laden** reads `/api/media` and **Kernbilder auswählen** picks the first `maxImages` gallery photos in website order.
3. **Google Lens exakte Treffer** asks SerpApi (`engine=google_lens`, `type=exact_matches`) for pages that show the *same* photo. It sends one request every 2 seconds. Only exact matches are used: Lens's general "visual matches" are similar-looking villas of other owners and would be noise.
4. **Fundstellen auswerten** drops our own pages and removes duplicates. It reports only URLs that were not reported in an earlier run; seen URLs are kept in the workflow's static data.
5. **Etwas zu melden?** sends the HTML report by email only when there are new finds or failed searches. A month with no finds sends nothing.

Cost: 15 searches per month. The SerpApi free plan currently includes 250.

## Setup

1. In n8n, choose **Workflows → Import from File** and pick `image-monitoring.workflow.json`.
2. Create a credential of type **Query Auth**: Name `api_key`, Value = your SerpApi API key. Select it in the node **Google Lens exakte Treffer**. The key is never stored in this repository.
3. In **Bericht per E-Mail**, select your SMTP credential. The sender address must be one that SMTP account may send as. It defaults to the report address in **Einstellungen**.
4. Click **Test workflow** once. A manual run reports every exact match it finds and remembers nothing, because n8n only saves static data for production runs.
5. Activate the workflow.

## When something is found

Save evidence first: a screenshot with the address bar and date, and a copy via web.archive.org "Save Page Now". Then follow the escalation steps in the image-protection plan: report the listing on the platform, ask the site owner to remove the photo, and so on.
