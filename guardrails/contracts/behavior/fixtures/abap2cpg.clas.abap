CLASS zcl_guardrail DEFINITION PUBLIC.
  PUBLIC SECTION.
    METHODS run
      IMPORTING
        iv_input TYPE string
      RETURNING
        VALUE(rv_result) TYPE string.
ENDCLASS.
CLASS zcl_guardrail IMPLEMENTATION.
  METHOD run.
    DATA lv_value TYPE string.
    lv_value = iv_input.
    rv_result = lv_value.
  ENDMETHOD.
ENDCLASS.
