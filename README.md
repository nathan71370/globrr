<div align="center">

<img src="client/public/icons/icon-192.png" width="96" alt="" />

# Globrr

**Your trips on a 3D globe, to share with friends.**

Each member keeps their trips, made of steps, and sees them drawn as routes on a spinning globe: a self-hosted take on Polarsteps for a family or a group of friends.

[![Docker image](https://github.com/nathan71370/globrr/actions/workflows/docker.yml/badge.svg)](https://github.com/nathan71370/globrr/actions/workflows/docker.yml)
[![MIT license](https://img.shields.io/badge/license-MIT-black)](LICENSE)

<a href="https://buymeacoffee.com/AzRoDoRzA"><img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" alt="Buy Me a Coffee" height="40"></a>

</div>

![A trip open on the globe: its steps, dates and notes in the panel, its route drawn across the Pacific from Tokyo to San Francisco](docs/screenshots/trip.png)

## What it does

- **Trips made of steps**: place a step by searching for a place or by tapping the globe, drag to reorder, add dates and notes. The country of each step is found for you.
- **A 3D globe**: routes follow the shortest path, even across the Pacific, and the trip you open is highlighted.
- **Replay**: watch a trip being drawn again on the globe, one step after the other.
- **Getting from step to step**: say how you travelled between two steps (plane, train, car, bus, boat, on foot) and how long it took. Legs by car or bus are drawn along the real road.
- **Done, ongoing, planned**: decided by the dates; a trip without dates is simply a plan.
- **Photos**: put an album link on a trip or a step. Immich shared links and iCloud shared albums (public website) show their photos right in Globrr; Google Photos and any other link open the album. Or link your own Immich once, and every trip shows the photos taken during its dates. Globrr stores no photo.
- **Import from Immich**: give your Immich address and a read-only API key, and Globrr proposes trips, with their steps, from the dates and places of your photos. You pick the ones to keep.
- **Import a file**: a GPX or KML file, or the JSON export of your Google Maps Timeline, becomes a trip with its steps. The file is read in your browser; for a Timeline you pick the dates to keep.
- **Import your Google Maps Timeline**: in the settings, the export of your Timeline gives every trip it holds. You give your home, Globrr lists each stay away from it, you tick the ones to create. The file stays in your browser; on creation each step is named after its town, asked to the place search service for its position rounded to about a kilometre. A stopover (an airport where you change planes) is no step, and each leg takes the means of transport the Timeline recorded, shown as a pictogram on the trip's line.
- **AI ideas**: describe the trip you feel like in a few words and an AI service suggests destinations, numbered on the globe, each one a tap away from a planned trip. Each member brings their own key (Anthropic, or any OpenAI-compatible service such as Groq).
- **Organizer**: a private tab on each of your trips for the budget, bookings, expenses, things to do and a note. Only you see it.
- **Year in review**: the countries, kilometres and longest trip of each year, drawn as a picture you can share or download.
- **Badges**: ten countries, a first trip outside Europe, a continent completed. Each globe shows the ones it has earned and how far the others are.
- **Regions visited**: zoom in on a country and the regions holding one of your steps fill in (French regions, American states, provinces), with a count such as "7 of 13 regions".
- **On this day**: when a step of a past trip falls on today's date, the home shows it; one tap opens the trip on that step.
- **Favourites**: mark a step with a heart; one tap on the globe then shows only the favourites, on your globe or a friend's, to know what to recommend or where to go back.
- **Public link**: show one trip to someone who has no account, on a read-only page at an address nobody can guess. It shows the route and the notes, never the photos or the organizer, and you can take it back.
- **Wishlist and draw**: tick the countries you dream of, then let the planet spin and descend on your next destination, drawn at random.
- **With friends**: browse the other members' globes, read-only, and see how many countries and kilometres each has covered. Like a friend's trip? Copy its itinerary into your own trips to prepare yours: the places come along, their dates, notes and photos stay theirs.
- **Offline**: once opened with a connection, the installed app shows your trips and their organizer without a network (read-only), handy on the spot. The copy leaves the device when you sign out.
- **In English or French**, light and dark themes, designed for phones too, installable as an app.

| My globe | Photos of a trip |
| --- | --- |
| ![The home globe with the member's trips, wished countries dotted and visited ones hatched](docs/screenshots/globe.png) | ![The Photos tab of a trip: an album shown as a justified grid next to the globe](docs/screenshots/photos.png) |

| Organisation (private) | Wishlist |
| --- | --- |
| ![The private Organisation tab of a planned trip: budget, what is paid and left to pay, bookings and expenses](docs/screenshots/organizer.png) | ![The wishlist: ticked countries with a short note each, then every country by continent](docs/screenshots/wishlist.png) |

| AI ideas | Pick for me |
| --- | --- |
| ![AI ideas: six beach destinations for October listed beside the globe, Langkawi highlighted on it](docs/screenshots/ideas.png) | ![The result of a draw: the globe has landed on Vietnam, its outline lit, with buttons to plan the trip or draw again](docs/screenshots/draw.png) |

| A member's profile | Dark theme |
| --- | --- |
| ![Another member's profile: their trips across Europe on the map, their stats and their wishlist](docs/screenshots/profile.png) | ![A trip around Australia, New Zealand and Fiji in the dark theme](docs/screenshots/trip-dark.png) |

<div align="center">
<img src="docs/screenshots/phone-globe.png" width="300" alt="The globe on a phone, with the trips in a sheet at the bottom" />
<img src="docs/screenshots/phone-trip.png" width="300" alt="A trip on a phone: its steps and a step's photos" />
</div>

## Install

All you need is Docker. The image is prebuilt for `linux/amd64` and `linux/arm64`.

```bash
docker run -d --name globrr -p 3000:3000 -v globrr-data:/data ghcr.io/nathan71370/globrr:latest
```

Then open http://localhost:3000: Globrr asks you to create the first account, which becomes the admin. The others join with an invitation link the admin creates in the settings. With Docker Compose, grab [`compose.yaml`](compose.yaml) and [`.env.example`](.env.example) (copy it to `.env`), then run:

```bash
docker compose up -d
```

Behind Traefik, [`compose.traefik.yaml`](compose.traefik.yaml) does the same without publishing a port, with `GLOBRR_HOST=globe.example.com`. To build the image from source instead of pulling it, add [`compose.build.yaml`](compose.build.yaml):

```bash
docker compose -f compose.yaml -f compose.build.yaml up -d --build
```

> [!IMPORTANT]
> As soon as Globrr is reachable from outside your local network, serve it over **https** behind a reverse proxy and set `PUBLIC_ORIGIN` to its address: the session cookie is then marked secure.

All the data lives in a single SQLite file, `/data/globrr.db` (with its `-wal` and `-shm` companions while it runs): backing up the volume is enough. For a copy taken while Globrr is running, stop the container first or use `sqlite3 globrr.db ".backup copy.db"`.

## Sign-in modes

`AUTH_MODE` decides who can get in.

| Value | What you get |
| --- | --- |
| `local` (default) | Globrr keeps the accounts: a username and a password. The first account is the admin; anyone else needs an invitation link. |
| `none` | No sign-in, a single user (named by `GLOBRR_USER`). Anyone who reaches the address reads and changes everything: keep it on a private network. |
| `oidc` | Sign-in through your own OpenID Connect provider (Authentik, Keycloak, Authelia, Pocket ID, Zitadel…). Add [`compose.oidc.yaml`](compose.oidc.yaml) on top of either compose file, and register at the provider the redirect URI `<APP_URL>/auth/callback` and the post-logout redirect URI `<APP_URL>/`. Default as soon as `OIDC_ISSUER` is set. |

> [!WARNING]
> A fresh `local` instance has no account yet, and the first visitor creates the admin one. Create yours before exposing Globrr to the internet, or use `oidc`.

In `oidc` mode, the settings screen links to `/auth/account`, which sends the person to the provider's own account page and back; it works with a provider that announces that page as `account_endpoint` in its discovery document, and answers 404 with any other.

In `oidc` mode, whoever has `OIDC_ADMIN_GROUP` among the groups the provider sends is an admin. Many providers only send groups for a specific scope: add it to `OIDC_SCOPES` (often `groups`). An unknown `AUTH_MODE` value, or `oidc` without its required variables, stops the server with a message naming what is missing.

## Configuration

Everything is optional except what `oidc` needs. Template: [`.env.example`](.env.example).

| Variable | Default | Meaning |
| --- | --- | --- |
| `AUTH_MODE` | `local` (`oidc` when `OIDC_ISSUER` is set) | `local`, `none` or `oidc` |
| `GLOBRR_USER` | `Me` | The user's name in `none` mode |
| `PUBLIC_ORIGIN` | | Public address behind a proxy, e.g. `https://globe.example.com`; with `https` the session cookie is marked secure |
| `APP_URL` | | `oidc` only, required: public address of Globrr, without a path |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | | `oidc` only, required: your provider |
| `OIDC_SCOPES` | `openid profile email` | Add the scope that makes your provider send groups |
| `OIDC_GROUPS_CLAIM`, `OIDC_ADMIN_GROUP` | `groups`, `admin` | Members of that group are Globrr admins |
| `OIDC_ALLOWED_GROUPS` | (everyone the provider lets in) | Comma-separated groups allowed to sign in |
| `HOME_URL` | | Address of a start page listing your apps, e.g. `https://start.example.com`: a home button in the header leads there. No button without it |
| `MAP_TILES_URL` | `https://tiles.openfreemap.org/planet` | Vector tiles of the map (OpenFreeMap by default). Must be a TileJSON address serving the OpenMapTiles schema |
| `MAP_GLYPHS_URL` | `https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf` | Font files of the map labels (`Noto Sans Regular` is requested). Set it, with `MAP_TILES_URL`, to run the map entirely from your own server |
| `GEOCODER_URL` | `https://photon.komoot.io` | A [Photon](https://github.com/komoot/photon) server for place search; only the search text and language are sent to it, and, when a file's steps are named after their town, their positions rounded to about a kilometre |
| `GEOCODER_FALLBACK_URL` | `https://nominatim.openstreetmap.org` | A [Nominatim](https://nominatim.org) server asked when the Photon server does not answer; the same things are sent to it, one request a second. `off`: no second server |
| `ROUTER_URL` | `https://router.project-osrm.org` | An [OSRM](https://project-osrm.org) server that draws the legs travelled by car or bus along the road; only the two rounded positions of a leg are sent to it. `off` keeps straight lines |
| `PUBLIC_LINKS` | `on` | Lets the owner of a trip make a public, read-only page of it (`/share/<random>`), the one thing served without an account. `off`: no link can be made and none is served |
| `SECRET_KEY` | (a random key in `DATA_DIR/ai-secret.key`) | Secret that encrypts the keys members save (AI service, Immich). Set it before the first key is saved and keep it out of the data folder's backups; changing it makes the saved keys unreadable (members paste them again). Without it, Globrr creates a random one next to the database on first start. See [AI ideas](#ai-ideas) |
| `PHOTO_ALLOWED_HOSTS` | | Comma-separated host names of private album servers Globrr may read: `host` allows port 443 only, `host:port` that port only. See [Photos](#photos) |
| `TZ` | `UTC` | Time zone of the server: decides which day is "today", so the day a trip becomes ongoing, then done |
| `DATA_DIR` | `/data` in the image | Where `globrr.db` lives |
| `PORT` | `3000` | Port the server listens on |

The compose files add their own: `GLOBRR_PORT` (the published port of `compose.yaml`, default `3000`), and for `compose.traefik.yaml` `GLOBRR_HOST` (required; `PUBLIC_ORIGIN` is set from it), `TRAEFIK_NETWORK` (default `traefik`) and `TRAEFIK_ENTRYPOINT` (default `websecure`).

## Map and place search

The map uses [OpenFreeMap](https://openfreemap.org) vector tiles and the place search uses [Photon](https://photon.komoot.io). Both are public services that need no API key. To use your own servers instead:

- **Tiles**: point `MAP_TILES_URL` at any TileJSON address that serves the [OpenMapTiles](https://openmaptiles.org) schema (a self-hosted OpenFreeMap, or [tileserver-gl](https://github.com/maptiler/tileserver-gl) with an OpenMapTiles extract), and `MAP_GLYPHS_URL` at its font files (`{fontstack}` and `{range}` are filled in by the map). The browser fetches them directly.
- **Place search**: point `GEOCODER_URL` at your own [Photon](https://github.com/komoot/photon) server. The Globrr server calls it, sending only the search text and the language (and, to name the steps of an imported file after their town, their positions rounded to about a kilometre). When it does not answer, a [Nominatim](https://nominatim.org) server is asked the same thing instead: point `GEOCODER_FALLBACK_URL` at your own, or set it to `off`.
- **Road legs**: a leg marked car or bus is drawn along the real road, asked once to the public [OSRM](https://project-osrm.org) demo server and then kept. Point `ROUTER_URL` at your own OSRM server, or set it to `off` for straight lines. The Globrr server calls it, sending only the two positions, rounded to about 100 m.

The globe itself (country outlines, the visited and wished tints) needs neither: country shapes ship with Globrr. If the tiles are unreachable, the globe still shows plain land and your routes.

## Photos

A trip or a step can carry an album link, readable by every member. For an **Immich** shared link (`https://<your-immich>/share/<key>` or `/s/<slug>`, without a password) and an **iCloud** shared album with *Public Website* on, the Globrr server reads the album and passes the images through; it keeps a listing in memory for ten minutes and never stores a photo. Google Photos and any other link get an "Open album" button only, which is always there anyway. Password-protected Immich links are not supported: the Photos tab says so and keeps the button.

Because the server fetches addresses that members type, it only goes to public addresses over https: loopback, private, link-local, CGNAT (`100.64.0.0/10`), unique-local and multicast addresses are refused, bare IP addresses too, and redirects are checked again at each hop. An Immich reachable only on your local network (or over a VPN) is therefore refused until you list its host name in `PHOTO_ALLOWED_HOSTS`, for example `PHOTO_ALLOWED_HOSTS=photos.home.example` (port 443), or `photos.home.example:2283` for an Immich served on another port.

> [!WARNING]
> Listing a host lets any member make the Globrr server send requests to it: in practice its shared-link API (album listings and thumbnails, with keys the member supplies) and, for the [Immich import](#import-from-immich), its timeline (with the member's own API key). List only your own album server, never a host that serves anything else.

## Photos from your Immich library

Settings → *Photos from Immich* links your account to your own Immich server (Immich 2.0 or later). From then on each of your trips has a Photos tab with the photos you took between its dates, and each dated step shows the ones taken near it, with no album to make. You give the address of your Immich and an API key with two permissions, **`asset.read`** (to list photos) and **`asset.view`** (to show them); Globrr checks both before saving.

- **Which photos**: only geotagged photos of your own timeline, by the day they were taken where you were. Archived, hidden, locked and trashed photos, partners' photos, videos and photos without a position (screenshots, scans) are left out, so archiving a photo in Immich takes it out of Globrr. On a day two steps share, a photo goes to the nearer step.
- **Who sees them**: every member who can read your trips, as with an album link. An album link on a trip or a step takes over from the library there.
- **The key**: unlike the import, this key is stored, since it is needed each time photos are shown. It is encrypted in the database (AES-256-GCM, with `SECRET_KEY` or a secret file made in the data directory, like the AI keys), sent to your Immich in a header only, never sent back to a browser and never logged. *Unlink* deletes it. If Immich refuses the key later, the photos stop and Settings says so.
- **Nothing is copied**: listings of the months concerned live in memory for ten minutes, thumbnails and previews are streamed through the server, never the original files. Only photos of a trip's or step's own days can be asked for.

The same network rules as album links apply (public https addresses only, or a host listed in `PHOTO_ALLOWED_HOSTS`).

## Import from Immich

Settings → *Import from Immich* reads your Immich library and proposes the trips it finds; nothing is created until you choose. You give:

- the address of your Immich server (Immich 2.0 or later), for example `https://photos.example.com`;
- an API key: in Immich, *Account settings → API keys → New API key*, tick **only** the permission **`asset.read`** (Immich 2.x and 3.x alike);
- your home, or up to five homes (somewhere you lived), to tell trips from everyday photos.

Globrr then reads the date, position and city of every geotagged photo (photos without a position are ignored), month by month, for five minutes at most. A month too large to read in one go (tens of thousands of photos) is left out and the screen says how many were; at most two imports run at once on a server. A trip is a run of photos more than 100 km from every home (the distance can be changed in the form, 20 to 1000 km); it ends once you are back home (three photos taken there) or after four days without a photo. A couple of photos at home in the middle of a trip (a stray position, a photo synced late) do not split it, and fewer than three photos away (a stray position, a wrong GPS fix) make no proposal. Add as homes the places where you often stay (family, a second home): they will not count as trips. Photos are ordered by the real time they were taken, so a flight home across time zones does not cut a trip short. A step is a group of at least three photos within 30 km of each other, named after the city Immich found; its country is the one Immich found, or else worked out from its position. Step positions are rounded to about 1 km (0.01°), so an imported step never pinpoints an address. A short outing (a single calendar day and fewer than ten photos) and a proposal whose dates overlap a trip you already have are proposed unchecked. You can rename proposals and merge one with the next before importing; imported trips are ordinary trips, editable afterwards. No photo is copied: to see a trip's photos in Globrr, [link your Immich library](#photos-from-your-immich-library) or put an album link on the trip.

**The import never stores the API key.** It stays in the server's memory while your library is read, then is dropped; it is never written to the database, a file or a log, and never sent back. The proposals are kept in memory for an hour; to import again later, paste the key again. Each member imports into their own account only, at most six scans an hour.

The same network rules as album links apply: https only, and a server on a private network needs its host in `PHOTO_ALLOWED_HOSTS`.

## Organizer

Each of your trips has an *Organisation* tab for preparing it: a planned budget against what the trip costs, the bookings (lodging, transport, activities…) with their dates, price and link, the expenses line by line, paid or still to pay, the things to do before leaving, and a private note.

**All of it is visible only to the trip's owner.** Another member who asks for it gets a 404, as if it did not exist, and none of it appears in the trips, profiles or members lists, not even the totals.

Each trip has one currency and Globrr never converts: changing the currency keeps the numbers as they are (45 € becomes $45). Going to a currency with fewer decimals rounds the amounts (12,50 € becomes ¥13). Deleting a trip deletes its organizer.

## Wishlist and draw

The *Wishlist* tab lists every country and territory by continent, with a search. Tick the ones you want to visit and add a short note if you like ("Northern lights, in winter"). Wished countries get a light dotted tint on your globe, and the other members see your wishes on your profile, read-only.

*Pick for me* (on the wishlist and on your globe) draws a destination at random:

- from **your wishlist**, or from **all countries** (the 197 sovereign states);
- **without the countries you have visited**, ticked by default: a country counts as visited when a step of a done or ongoing trip is in it;
- the draw is uniform (the browser's cryptographic random numbers) and never gives the same country twice in a row.

The globe then spins for seven seconds, slows down and dives onto the country, whose outline lights up before its name appears. Click, tap or press Escape to skip to the result. With *reduce motion* turned on in your system, the result simply fades in. From the result, *Plan this trip* creates a planned trip named after the country, with a first step there, and opens it; *Draw again* spins once more; *Add to wishlist* keeps the country for later, with the place in its note. The last answer is kept with your account, so it is still there when you come back.

![The result of a draw: the globe has landed on Vietnam, its outline lit, with buttons to plan the trip or draw again](docs/screenshots/draw.png)

## AI ideas

The *Ideas* tab turns a wish into destinations: "a white sand beach, 30 °C in October", "a week of mountain hiking in June, sleeping in huts". An AI service suggests five or six places, each with its country, why it fits and when to go. They appear numbered on the globe; hovering or choosing one colours its pin and flies there. *Plan this trip* creates a planned trip with a first step at that place and opens it, *Add to wishlist* keeps the country for later. Countries you have visited are left out unless you untick the box.

![AI ideas: six beach destinations for October listed beside the globe, Langkawi highlighted on it](docs/screenshots/ideas.png)

**Each member uses their own key**, pasted once in *Settings → AI*: Globrr has no key of its own and nothing to configure server-side. Two kinds of service work:

| Key | Service | Default model |
| --- | --- | --- |
| `sk-ant-…` | [Anthropic](https://console.anthropic.com/settings/keys) | `claude-opus-5-6` |
| any other | An OpenAI-compatible chat API, [Groq](https://console.groq.com/keys) by default (`https://api.groq.com/openai/v1`) | `openai/gpt-oss-20b` |

Under *Advanced*, a member can point the key at another address (any OpenAI-compatible service, or an Anthropic-compatible proxy) and another model. The same network rules as album links apply: https only, and an address on a private network (a local model server, for instance) needs its host in `PHOTO_ALLOWED_HOSTS`.

**What is sent to the model**: the wish as typed, the interface language, today's date, and the two-letter codes of the countries you have visited and wished for. Nothing else: no trip names, places, dates, notes, photos or names of members. The answer is checked before it is shown: known countries only (a territory the list has, such as French Polynesia or New Caledonia, keeps its own name; one it lacks, such as Réunion or the Canary Islands, is filed under its state), coordinates kept when they are inside the country or within 300 km of it and replaced by the country's own point otherwise, length limits. A model or request the service refuses is reported as such, so a wrong model name in *Advanced* is easy to spot. Each member can ask 30 times an hour.

**How the key is kept**: it is encrypted (AES-256-GCM, bound to the member's account) before it reaches the database, never sent back to the browser (*Settings* shows only its last four characters) and never written to the logs. The encryption key comes from `SECRET_KEY`, or else from `ai-secret.key`, created at random next to the database on first start (readable by its owner only). This protects the keys in a copy of the database alone; someone who has both the database and the secret (the whole data folder of a backup, for instance), or who controls the server, can read them. **Set `SECRET_KEY` before the first key is saved**, keep it out of the data folder's backups (a backup holding both the database and the secret holds readable keys), and know that changing it, or losing it, makes the saved keys unreadable: each member then pastes theirs again.

Removing your key in *Settings* deletes it. With accounts kept by Globrr (`local`), deleting an account deletes its key; with sign-in through a provider (`oidc`), Globrr is not told when someone leaves, so the key stays until it is removed in *Settings*.

## Development

Node 26 (the current LTS) and npm. A single container in production: a [Hono](https://hono.dev) server on `node:sqlite`, and a React 19 client built with Vite and [MapLibre GL](https://maplibre.org).

```bash
npm install
npm run seed         # demo data (empty database only), see below
npm run dev          # client on http://localhost:5189, API on port 3009
npm test             # client and server tests
npm run typecheck
npm run build
```

In development, you are signed in as the demo member Camille (admin), with Bob and Alice as the other members (`DEV_USER`, `DEV_MEMBERS`), and there is nothing to configure. To work on the real sign-in screens: `AUTH_MODE=local npm run dev`.

### Demo data

To try Globrr with invented trips, on an empty database (it refuses to touch one that has data):

```bash
npm run seed
```

It creates three members (Camille, Bob and Alice) and eight trips, one of them ongoing and two planned, with the private organizer of one planned trip and a few wishes; one trip and one of its steps carry an example album link (an "Open album" button only, nothing is fetched). Sign-in follows `AUTH_MODE`: in `local` the three accounts exist with the password `globrr-demo` (for trying only); in `oidc` they are the ids 1 to 3 that `npm run dev` hands out; in `none` every trip belongs to the single user. The screenshots above are this demo data.

Each screen keeps its French and English texts side by side at the top of its file; the server does the same for its messages (`server/src/i18n.ts`). Contributions are welcome, new languages included.

## Support

Globrr is free and stays that way. If it is useful to you, you can buy me a coffee.

<a href="https://buymeacoffee.com/AzRoDoRzA"><img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" alt="Buy Me a Coffee" height="48"></a>

## Credits

Map tiles and fonts by [OpenFreeMap](https://openfreemap.org), using the [OpenMapTiles](https://openmaptiles.org) schema, with data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors. Country and region shapes from [Natural Earth](https://www.naturalearthdata.com) (public domain). Place search by [Photon](https://photon.komoot.io), from komoot, and by [Nominatim](https://nominatim.org) when Photon does not answer, both on OpenStreetMap data.

## License

[MIT](LICENSE), nathan71370 and Globrr contributors.
