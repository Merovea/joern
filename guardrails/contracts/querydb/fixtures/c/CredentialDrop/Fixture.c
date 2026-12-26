void bad1() {
  setresuid();
}

void bad3() {
  setgroups();
  setresuid();
}

void bad2() {
  setresgid();
  setresuid();
}
