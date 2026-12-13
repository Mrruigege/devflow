# syntax=docker/dockerfile:1

FROM golang:1.25-alpine AS builder
WORKDIR /src

RUN apk add --no-cache git ca-certificates tzdata

COPY backend/go.mod backend/go.sum ./
RUN go mod download

COPY backend/ .
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/devflow-server ./cmd/server

FROM alpine:3.21
WORKDIR /app

RUN apk add --no-cache ca-certificates git tzdata curl && \
    mkdir -p /app/data /app/workspace

ENV TZ=Asia/Shanghai

COPY --from=builder /out/devflow-server /app/devflow-server
COPY backend/config.yaml /app/config.yaml
COPY backend/config.sqlite.yaml /app/config.sqlite.yaml

EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8080/api/health || exit 1

ENTRYPOINT ["/app/devflow-server"]
