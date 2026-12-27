void unchecked_read() {
  read(fd, buf, sizeof(buf));
}

void checks_something_else() {
  int nbytes = read(fd, buf, sizeof(buf));
  if (foo != sizeof(buf)) {
  }
}
