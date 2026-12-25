FROM node:24-alpine

WORKDIR /app

# Copy application source (zero external npm dependencies needed)
COPY . .

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000

CMD ["node", "server.js"]
