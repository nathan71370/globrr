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
> Listing a host lets any member make the Globrr server send requests to it: in practice its shared-link API (album listings and thumbnails, with keys the member supplies). List only your own album server, never a host that serves anything else.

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
