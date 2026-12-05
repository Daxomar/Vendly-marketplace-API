# Production image for the API.
# Local development does not use this: run `npm run dev` instead.

FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
# Run as the image's limited "node" user, not root: if something ever goes wrong
# inside the app, an attacker gets far less power over the container.
USER node
EXPOSE 5000
CMD ["node", "dist/server.js"]
