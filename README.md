# order-service

Public entry point of the Christmas shop. Accepts a gift order, gets the gift, price and delivery estimate from three other services, and returns the total.

## Requirements

| | |
|---|---|
| Language | Node.js 20 or newer |
| Dependencies | None. No npm packages, so there is no lock file and no `npm install` |
| Port | `8080`, HTTP |
| Storage | **In memory only.** Orders are lost on restart |
| Calls other services | `gift-catalog`, `wrap-pricing`, `sleigh-delivery` over HTTP |

Run **one replica only**: each replica would have its own separate orders.

## Configuration

| Variable | Required | Default | Meaning |
|---|---|---|---|
| `CATALOG_URL` | **yes** | - | Base URL of `gift-catalog`, e.g. `http://gift-catalog:8081` |
| `PRICING_URL` | **yes** | - | Base URL of `wrap-pricing`, e.g. `http://wrap-pricing:8082` |
| `DELIVERY_URL` | **yes** | - | Base URL of `sleigh-delivery`, e.g. `http://sleigh-delivery:8083` |
| `PORT` | no | `8080` | Port to listen on (all interfaces) |

If a required URL is missing or invalid, the service prints the reason and exits with code 1. In containers do not use `localhost` in these URLs: it means the container itself.

## Build

No build step. Runtime files: `package.json` and `src/`.

## Run

```sh
node src/server.js
```

Prefer this over `npm start` in containers, so that Node receives stop signals directly.

## Operations

- **Health:** `GET /health` returns `200 {"status":"ok"}`. It does not check the other three services
- **Startup order:** any. The other services are only called when an order is created; if one is down, the order fails with `502`
- **Upstream timeout:** 3 seconds per call
- **Logs:** stdout/stderr
- **Stop:** `SIGTERM`; finishes open requests first
- **Privileges:** does not need root and writes no files

## API

| Request | Response |
|---|---|
| `POST /orders` | `201` with the order; `400` or `404` for wrong input; `502` if another service fails |
| `GET /orders/{id}` | The order, or `404` |

Order fields: `giftId` and `country` are required; `quantity` (default 1) and `wrapping` (default `none`) are optional.

```sh
curl -d '{"giftId":"teddy","quantity":2,"wrapping":"deluxe","country":"FI"}' http://localhost:8080/orders
```
