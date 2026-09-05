# ---- 构建阶段（node:slim 走 glibc，避免 tailwind/rolldown 等原生二进制的 musl 兼容问题）----
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# ---- 运行阶段：nginx 静态托管 + /api、/blog 反代 NestJS ----
FROM nginx:alpine
COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
