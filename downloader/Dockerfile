# syntax=docker/dockerfile:1

FROM golang:1.27-alpine AS builder
WORKDIR /src

COPY go.mod go.sum ./
RUN go mod download

COPY . .
ARG VERSION=0.1.0
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w -X main.version=${VERSION}" -o /out/airkino-downloader ./cmd/airkino-downloader

FROM alpine:3.21

RUN apk add --no-cache ca-certificates tzdata \
  && addgroup -S airkino \
  && adduser -S -G airkino -h /data airkino \
  && mkdir -p /data/downloads /data/state \
  && chown -R airkino:airkino /data

COPY --from=builder /out/airkino-downloader /usr/local/bin/airkino-downloader

USER airkino
WORKDIR /data

ENV DOWNLOAD_DIR=/data/downloads \
  STATE_DIR=/data/state

# Pure outbound worker: intentionally exposes no inbound HTTP ports.
ENTRYPOINT ["/usr/local/bin/airkino-downloader"]
