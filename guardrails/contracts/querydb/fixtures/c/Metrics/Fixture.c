int too_many_params(int first, int second, int third, int fourth, int fifth) {
  return first + second + third + fourth + fifth;
}

int high_cyclomatic_complexity(int value) {
  while (1) {
    for (int index = 0; index < 10; index++) {
      value++;
    }
    if (foo()) {
      value++;
    }
  }
  if (value > 10) {
    for (int index = 0; index < 10; index++) {
      value++;
    }
  }
  return value;
}

int func_with_multiple_returns(int value) {
  if (value > 10) {
    return 0;
  } else {
    return 1;
  }
}

int high_number_of_loops() {
  for (int index = 0; index < 10; index++) {
    foo();
  }
  int count = 0;
  do {
    count++;
  } while (count < 10);
  while (foo()) {
    bar();
  }
  while (bar()) {
    foo();
  }
  while (foo()) {
    bar();
  }
  return count;
}

int func_with_nesting_depth_4(int first, int second) {
  if (first > 10) {
    if (second > first) {
      for (int index = 0; index < second; index++) {
        while (foo()) {
          bar();
        }
      }
    }
  }
  return 0;
}
