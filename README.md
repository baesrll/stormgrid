# StormGrid

Radar, weather warnings, traffic cameras and storm chaser streams.

## Put it on Cloudflare

1. In the Cloudflare dashboard open **Workers & Pages**, choose **Create**, then **Import a repository**.
2. Pick this repository. Keep the build command empty and the deploy command `npx wrangler deploy`.
3. Deploy. Every push to the main branch then updates the site.

## Run it on your computer

    npm install
    npm run dev

## Cameras

California, New York City, Oregon, Washington, Iowa, Illinois, Maryland, Delaware, British Columbia and London need no key.
Live HLS video plays for California, Iowa, Maryland and Delaware; London has short MP4 clips.
For New York State, add a secret named `NY511_KEY` in the Worker's settings.
Feeds are listed in `src/feeds.js`. Camera pictures belong to the agencies that publish them; check each agency's terms before a public or commercial launch.

## Storm chasers

Edit `public/chasers.js`.
