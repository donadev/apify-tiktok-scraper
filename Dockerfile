# Apify base image with Playwright + Chromium preinstalled
FROM apify/actor-node-playwright-chrome:20

# Copy manifests and install prod deps (browsers already in base image)
COPY --chown=myuser package.json ./
RUN npm --quiet set progress=false \
    && npm install --omit=dev --omit=optional \
    && echo "Installed NPM packages:" \
    && (npm list --omit=dev --all || true) \
    && echo "Node.js version:" \
    && node --version \
    && echo "NPM version:" \
    && npm --version

# Copy source last for better layer caching
COPY --chown=myuser . ./

CMD ["npm", "start", "--silent"]
