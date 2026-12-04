# EchoVault backend image: ONE image that can run any of the four processes
# (gateway, library, playlist, recommendation). Pick one with the SERVICE
# environment variable (default: gateway), e.g.
#
#   docker build -f services/Dockerfile -t echovault-services .
#   docker run -e SERVICE=library -e HOST=0.0.0.0 echovault-services
#
# The build context must be the REPOSITORY ROOT (not services/): the services
# reuse the app's pure domain logic from ../src through shared/domain.ts, so a
# few files from src/ are copied in next to services/. See docker-compose.yml
# for the full four-service setup.

FROM node:22-alpine

# Production-like defaults. HOST must be 0.0.0.0 inside a container, otherwise
# the service only listens on the container's own loopback interface.
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    SERVICE=gateway \
    DATA_DIR=/data

WORKDIR /app/services

# Install dependencies first so this layer is cached until the lockfile changes.
# tsx (a devDependency) is what runs the TypeScript sources, so keep dev deps.
COPY services/package.json services/package-lock.json ./
RUN npm ci --include=dev --no-audit --no-fund && npm cache clean --force

# The app's domain modules imported by services/shared/domain.ts (and the root
# package.json so Node resolves them exactly as it does in the repository).
COPY package.json /app/package.json
COPY src/types.ts /app/src/types.ts
COPY src/lib/format.ts src/lib/tracks.ts src/lib/playlists.ts src/lib/recommendations.ts \
     src/lib/audioFileManager.ts src/lib/audioSignature.ts src/lib/safePath.ts src/lib/scanConfig.ts \
     /app/src/lib/

# The services themselves.
COPY services/ ./

# Data lives in /data (mount one volume per service there). Owned by the
# unprivileged `node` user so a fresh named volume inherits writable ownership.
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]

# Ports used by default: gateway 4000, library 4001, playlist 4002, recommendation 4003.
EXPOSE 4000 4001 4002 4003

# Runs <SERVICE>/index.ts with tsx; refuses unknown names instead of failing obscurely.
CMD ["sh", "-c", "case \"$SERVICE\" in gateway|library|playlist|recommendation) exec node --import tsx \"$SERVICE/index.ts\" ;; *) echo \"Unknown SERVICE '$SERVICE' (use gateway, library, playlist or recommendation)\" >&2; exit 64 ;; esac"]
