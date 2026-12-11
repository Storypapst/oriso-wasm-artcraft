# Stage 1: the editors' static web builds, from the ArtCraft GitHub releases (checksummed).
FROM alpine:3.22 AS craft
RUN apk add --no-cache curl unzip brotli gzip
# The panel moves the frame by the height of the editors' own bar (CROP in ui/craft.js): check it, and
# run test/live.mjs, when changing a version.
ARG WORDCRAFT_TAG=v0.21.0
ARG GRIDCRAFT_TAG=v0.20.0
ARG PDFCRAFT_TAG=v0.23.2
COPY scripts/fetch-craft.sh /fetch-craft.sh
RUN --mount=type=secret,id=github_token,required=false \
	GITHUB_TOKEN=$(cat /run/secrets/github_token 2>/dev/null || true) \
	sh /fetch-craft.sh /craft wordcraft=$WORDCRAFT_TAG gridcraft=$GRIDCRAFT_TAG pdfcraft=$PDFCRAFT_TAG
# Precompressed copies next to the wasm and js (the server sends them when the client accepts
# br or gzip). The wasm files are 25-70 MB; the release zips show gzip alone saves about 40 %.
RUN find /craft -type f \( -name '*.wasm' -o -name '*.js' \) -exec brotli -q 9 -w 24 -k {} \; -exec gzip -9 -k {} \;

# Stage 2: a small Node server: manifest, web files and the encrypted file store (SQLite in
# DATA_FILE, on a volume).
FROM node:24-alpine
WORKDIR /app
COPY package.json ./
COPY src src
COPY ui ui
COPY --from=craft /craft ui/craft
RUN mkdir /data && chown node:node /data
USER node
ENV NODE_NO_WARNINGS=1 PORT=8080 DATA_FILE=/data/store.sqlite
VOLUME /data
EXPOSE 8080
CMD ["node", "src/server.mjs"]
