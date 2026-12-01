FROM node:22-alpine AS base
WORKDIR /app
COPY server.js task.js ./

# Used only by the Test stage: the build fails if a test fails
FROM base AS test
COPY test.js ./
RUN node --test test.js

# Final image (default target)
FROM base AS runtime
USER node
EXPOSE 3000
CMD ["node", "server.js"]
