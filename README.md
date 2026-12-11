<div align="center">

<img src="client/public/icons/icon-192.png" width="96" alt="" />

# Globrr

**Your trips on a 3D globe, to share with friends.**

Each member keeps their trips, made of steps, and sees them drawn as routes on a globe. A home-made, self-hosted take on Polarsteps.

[![MIT license](https://img.shields.io/badge/license-MIT-black)](LICENSE)

</div>

## What it does

- **Trips made of steps**: place a step by searching for a place or by tapping the globe, drag to reorder, add dates and notes. The country of each step is found for you.
- **A 3D globe**: routes follow the shortest path, even across the Pacific, and the trip you open is highlighted.
- **Done, ongoing, planned**: decided by the dates; a trip without dates is simply a plan.
- **Photos**: put an album link on a trip or a step. Immich shared links and iCloud shared albums (public website) show their photos right in Globrr; Google Photos and any other link open the album. Globrr stores no photo.
- **Import from Immich**: give your Immich address and a read-only API key, and Globrr proposes trips, with their steps, from the dates and places of your photos. You pick the ones to keep.
- **Wishlist and draw**: tick the countries you dream of, then let the globe spin and pick your next trip at random.
- **Organizer**: a private tab on each of your trips for the budget, bookings, expenses, things to do and a note. Only you see it.
- **With friends**: browse the other members' globes, read-only, and see how many countries and kilometres each has covered.
- **In English or French**, light and dark themes, installable as an app on a phone.

The map uses [OpenFreeMap](https://openfreemap.org) tiles and the place search uses [Photon](https://photon.komoot.io). Both are public services that need no API key, and both can be replaced by your own server (see below).

## Quick start

All you need is Docker.

```bash
docker compose up -d
```

Then open http://localhost:3000: Globrr asks you to create the first account, which becomes the admin. The others join with an invitation link the admin creates in the settings. The data lives in a single SQLite file in the `globrr-data` volume.

Behind Traefik, use [`compose.traefik.yaml`](compose.traefik.yaml) with `GLOBRR_HOST=globe.example.com`. To build the image from source instead of pulling it, add [`compose.build.yaml`](compose.build.yaml).

> [!IMPORTANT]
> As soon as Globrr is reachable from outside your local network, serve it over **https** behind a reverse proxy and set `PUBLIC_ORIGIN` to its address.

## Sign-in modes

`AUTH_MODE` decides who can get in.

| Value | What you get |
| --- | --- |
| `local` (default) | Globrr keeps the accounts: a username and a password. The first account is the admin; anyone else needs an invitation link. |
| `none` | No sign-in, a single user (named by `GLOBRR_USER`). Anyone who reaches the address reads and changes everything: keep it on a private network. |
| `oidc` | Sign-in through your own OpenID Connect provider (Authentik, Keycloak, Authelia, Pocket ID...). Add [`compose.oidc.yaml`](compose.oidc.yaml) and register the redirect URI `<APP_URL>/auth/callback`. |

> [!WARNING]
> A fresh `local` instance has no account yet, and the first visitor creates the admin one. Create yours before exposing Globrr to the internet, or use `oidc`.

## Settings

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
| `MAP_TILES_URL` | `https://tiles.openfreemap.org/planet` | Vector tiles of the map (OpenFreeMap by default). Must be a TileJSON address serving the OpenMapTiles schema |
| `MAP_GLYPHS_URL` | `https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf` | Font files of the map labels (`Noto Sans Regular` is requested). Set it, with `MAP_TILES_URL`, to run the map entirely from your own server |
| `GEOCODER_URL` | `https://photon.komoot.io` | A [Photon](https://github.com/komoot/photon) server for place search; only the search text and language are sent to it |
| `PHOTO_ALLOWED_HOSTS` | | Comma-separated host names of private album servers Globrr may read: `host` allows port 443 only, `host:port` that port only. See [Photos](#photos) |
| `TZ` | `UTC` | Time zone of the server: decides which day is "today", so the day a trip becomes ongoing, then done |
| `DATA_DIR` | `/data` in the image | Where `globrr.db` lives |
| `PORT` | `3000` | Port the server listens on (in Compose, `GLOBRR_PORT` is the published one) |

## Photos

A trip or a step can carry an album link, readable by every member. For an **Immich** shared link (`https://<your-immich>/share/<key>` or `/s/<slug>`, without a password) and an **iCloud** shared album with *Public Website* on, the Globrr server reads the album and passes the images through; it keeps a listing in memory for ten minutes and never stores a photo. Google Photos and any other link get an "Open album" button only, which is always there anyway. Password-protected Immich links are not supported: the Photos tab says so and keeps the button.

Because the server fetches addresses that members type, it only goes to public addresses over https: loopback, private, link-local, CGNAT (`100.64.0.0/10`), unique-local and multicast addresses are refused, bare IP addresses too, and redirects are checked again at each hop. An Immich reachable only on your local network (or over Tailscale) is therefore refused until you list its host name in `PHOTO_ALLOWED_HOSTS`, for example `PHOTO_ALLOWED_HOSTS=photos.home.example` (port 443), or `photos.home.example:2283` for an Immich served on another port.

> [!WARNING]
> Listing a host lets any member make the Globrr server send requests to it: in practice its shared-link API (album listings and thumbnails, with keys the member supplies) and, for the [Immich import](#import-from-immich), its timeline (with the member's own API key). List only your own album server, never a host that serves anything else.

## Wishlist and draw

The *Wishlist* tab lists every country and territory by continent, with a search. Tick the ones you want to visit and add a short note if you like ("Northern lights, in winter"). Wished countries get a light dotted tint on your globe, and the other members see your wishes on your profile, read-only.

*Pick for me* (on the wishlist and on your globe) draws a destination at random:

- from **your wishlist**, or from **all countries** (the 197 sovereign states);
- **without the countries you have visited**, ticked by default: a country counts as visited when a step of a done or ongoing trip is in it;
- the draw is uniform (the browser's cryptographic random numbers) and never gives the same country twice in a row.

The globe then spins for seven seconds, slows down and dives onto the country, whose outline lights up before its name appears. Click, tap or press Escape to skip to the result. With *reduce motion* turned on in your system, the result simply fades in. From the result, *Plan this trip* creates a planned trip named after the country, with a first step there, and opens it; *Draw again* spins once more; *Add to wishlist* keeps the country for later.

## Organizer

Each of your trips has an *Organizer* tab for preparing it: a planned budget against what the trip costs, the bookings (lodging, transport, activities…) with their dates, price and link, the expenses line by line, paid or still to pay, the things to do before leaving, and a private note.

**All of it is visible only to the trip's owner.** Another member who asks for it gets a 404, as if it did not exist, and none of it appears in the trips, profiles or members lists, not even the totals.

Each trip has one currency and Globrr never converts: changing the currency keeps the numbers as they are (45 € becomes $45). Going to a currency with fewer decimals rounds the amounts (12,50 € becomes ¥13). Deleting a trip deletes its organizer.

## Import from Immich

Settings → *Import from Immich* reads your Immich library and proposes the trips it finds; nothing is created until you choose. You give:

- the address of your Immich server (Immich 2.0 or later), for example `https://photos.example.com`;
- an API key: in Immich, *Account settings → API keys → New API key*, tick **only** the permission **`asset.read`** (Immich 2.x and 3.x alike);
- your home, or up to five homes (somewhere you lived), to tell trips from everyday photos.

Globrr then reads the date, position and city of every geotagged photo (photos without a position are ignored), month by month, for five minutes at most. A month too large to read in one go (tens of thousands of photos) is left out and the screen says how many were; at most two imports run at once on a server. A trip is a run of photos more than 100 km from every home (the distance can be changed in the form, 20 to 1000 km); it ends once you are back home (three photos taken there) or after four days without a photo. A couple of photos at home in the middle of a trip (a stray position, a photo synced late) do not split it, and fewer than three photos away (a stray position, a wrong GPS fix) make no proposal. Add as homes the places where you often stay (family, a second home): they will not count as trips. Photos are ordered by the real time they were taken, so a flight home across time zones does not cut a trip short. A step is a group of at least three photos within 30 km of each other, named after the city Immich found; its country is the one Immich found, or else worked out from its position. Step positions are rounded to about 1 km (0.01°), so an imported step never pinpoints an address. A short outing (a single calendar day and fewer than ten photos) and a proposal whose dates overlap a trip you already have are proposed unchecked. You can rename proposals and merge one with the next before importing; imported trips are ordinary trips, editable afterwards. No photo is copied: put an album link on a trip if you want its photos in Globrr.

**The API key is never stored.** It stays in the server's memory while your library is read, then is dropped; it is never written to the database, a file or a log, and never sent back. The proposals are kept in memory for an hour; to import again later, paste the key again. Each member imports into their own account only, at most six scans an hour.

The same network rules as album links apply: https only, and a server on a private network needs its host in `PHOTO_ALLOWED_HOSTS`.

## Demo data

To try Globrr with invented trips, on an empty database (it refuses to touch one that has data):

```bash
npm run seed
```

It creates three members (Camille, Bob and Alice) and eight trips, one of them ongoing and two planned; one trip and one of its steps carry an example album link (an "Open album" button only, nothing is fetched). Sign-in follows `AUTH_MODE`: in `local` the three accounts exist with the password `globrr-demo` (for trying only); in `oidc` they are the ids 1 to 3 that `npm run dev` hands out; in `none` every trip belongs to the single user.

## Development

Node 26 (the current LTS) and npm.

```bash
npm install
npm run dev          # client on :5189, API on :3009 (signed in as the demo member Camille)
npm test             # client and server tests
npm run typecheck
npm run build
```

The server is [Hono](https://hono.dev) on `node:sqlite`; the client is React 19 with Vite and [MapLibre GL](https://maplibre.org).

## License

[MIT](LICENSE)
