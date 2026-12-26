void return_not_checked(int sockfd, void *buf, size_t len, int flags) {
  send(sockfd, buf, len, flags);
}

void return_checked(int sockfd, void *buf, size_t len, int flags) {
  if (send(sockfd, buf, len, flags) <= 0) {
    return;
  }
}

void return_var_checked(int sockfd, void *buf, size_t len, int flags) {
  ssize_t ret = send(sockfd, buf, len, flags);
  if (ret <= 0) {
    return;
  }
}
