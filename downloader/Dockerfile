# syntax=docker/dockerfile:1

FROM golang:1.24-alpine AS builder
WORKDIR /src

COPY go.mod go.sum ./
RUN go mod download

COPY . .
ARG VERSION=0.1.0
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w -X main.version=${VERSION}" -o /out/zme-downloader ./cmd/zme-downloader

FROM alpine:3.21

RUN apk add --no-cache aria2 ca-certificates tzdata \
  && addgroup -S zme \
  && adduser -S -G zme -h /data zme \
  && mkdir -p /data/downloads \
  && chown -R zme:zme /data

COPY --from=builder /out/zme-downloader /usr/local/bin/zme-downloader

USER zme
WORKDIR /data

ENV DOWNLOAD_DIR=/data/downloads

# Pure outbound worker: intentionally exposes no inbound HTTP ports.
ENTRYPOINT ["/usr/local/bin/zme-downloader"]
