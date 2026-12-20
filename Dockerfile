FROM node:24-bookworm-slim AS build
WORKDIR /app
RUN npm install --global pnpm@12.0.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY index.html vite.config.ts tsconfig*.json ./
COPY public ./public
COPY src ./src
RUN pnpm build && pnpm test && pnpm prune --prod --ignore-scripts

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DATABASE_PATH=/data/dashboard.sqlite
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/dist ./dist
COPY --from=build /app/dist-ssr ./dist-ssr
COPY --from=build /app/public ./public
COPY --from=build /app/src/server ./src/server
COPY --from=build /app/src/data/catalog.ts /app/src/data/catalog-shared.ts /app/src/data/catalog.json /app/src/data/hosted.json ./src/data/
RUN mkdir /data && chown node:node /data && chmod 700 /data
USER node
# Catch missing runtime dependencies before replacing the running dashboard.
RUN node --input-type=module -e "import './src/server/app.ts'; import './dist-ssr/entry-server.js'"
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "src/server/index.ts"]
