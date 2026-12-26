void bad_field(a_struct_type *a_struct) {
  free(a_struct->ptr);
  if (something) {
    return;
  }
  a_struct->ptr = foo;
}

void bad_return(a_struct_type *a_struct) {
  void *value = NULL;
  a_struct->foo = value;
  free(value);
}

void *bad_post() {
  void *value = NULL;
  if (cond) {
    free(value);
  }
  return value;
}

void *false_positive() {
  void *value = NULL;
  free(value);
  if (cond) {
    value = NULL;
  } else {
    value = NULL;
  }
  return value;
}
