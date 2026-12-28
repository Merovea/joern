use std::fmt::Write as FmtWrite;

#[derive(Clone, Debug, PartialEq)]
pub enum OrderedJson {
    Null,
    Bool(bool),
    Number(i64),
    String(String),
    Array(Vec<OrderedJson>),
    Object(Vec<(String, OrderedJson)>),
}

impl OrderedJson {
    pub fn get(&self, key: &str) -> Option<&OrderedJson> {
        match self {
            OrderedJson::Object(entries) => entries
                .iter()
                .find(|(entry_key, _)| entry_key == key)
                .map(|(_, value)| value),
            _ => None,
        }
    }

    pub fn as_array(&self) -> Option<&[OrderedJson]> {
        match self {
            OrderedJson::Array(values) => Some(values),
            _ => None,
        }
    }

    pub fn as_str(&self) -> Option<&str> {
        match self {
            OrderedJson::String(value) => Some(value),
            _ => None,
        }
    }

    pub fn as_i64(&self) -> Option<i64> {
        match self {
            OrderedJson::Number(value) => Some(*value),
            _ => None,
        }
    }

    pub fn as_bool(&self) -> Option<bool> {
        match self {
            OrderedJson::Bool(value) => Some(*value),
            _ => None,
        }
    }

    pub fn render(&self) -> String {
        let mut output = String::new();
        render_value(self, 0, &mut output);
        output.push('\n');
        output
    }
}

fn escape_string(value: &str, output: &mut String) {
    output.push('"');
    for character in value.chars() {
        match character {
            '"' => output.push_str("\\\""),
            '\\' => output.push_str("\\\\"),
            '\u{0008}' => output.push_str("\\b"),
            '\u{000c}' => output.push_str("\\f"),
            '\n' => output.push_str("\\n"),
            '\r' => output.push_str("\\r"),
            '\t' => output.push_str("\\t"),
            character if character < '\u{0020}' => {
                let code = character as u32;
                let _ = write!(output, "\\u{code:04x}");
            }
            character => output.push(character),
        }
    }
    output.push('"');
}

fn push_indent(output: &mut String, indent: usize) {
    for _ in 0..indent {
        output.push(' ');
    }
}

fn render_value(value: &OrderedJson, indent: usize, output: &mut String) {
    match value {
        OrderedJson::Null => output.push_str("null"),
        OrderedJson::Bool(flag) => output.push_str(if *flag { "true" } else { "false" }),
        OrderedJson::Number(number) => {
            let _ = write!(output, "{number}");
        }
        OrderedJson::String(text) => escape_string(text, output),
        OrderedJson::Array(items) => {
            if items.is_empty() {
                output.push_str("[]");
                return;
            }
            output.push_str("[\n");
            for (index, item) in items.iter().enumerate() {
                push_indent(output, indent + 2);
                render_value(item, indent + 2, output);
                if index + 1 < items.len() {
                    output.push(',');
                }
                output.push('\n');
            }
            push_indent(output, indent);
            output.push(']');
        }
        OrderedJson::Object(entries) => {
            if entries.is_empty() {
                output.push_str("{}");
                return;
            }
            output.push_str("{\n");
            for (index, (key, item)) in entries.iter().enumerate() {
                push_indent(output, indent + 2);
                escape_string(key, output);
                output.push_str(": ");
                render_value(item, indent + 2, output);
                if index + 1 < entries.len() {
                    output.push(',');
                }
                output.push('\n');
            }
            push_indent(output, indent);
            output.push('}');
        }
    }
}

struct Parser<'a> {
    text: &'a str,
    bytes: &'a [u8],
    position: usize,
}

impl<'a> Parser<'a> {
    fn skip_whitespace(&mut self) {
        while self.position < self.bytes.len()
            && matches!(self.bytes[self.position], b' ' | b'\n' | b'\r' | b'\t')
        {
            self.position += 1;
        }
    }

    fn error(&self) -> String {
        "rust provider contract invalid JSON".to_string()
    }

    fn take_literal(&mut self, literal: &str) -> Result<(), String> {
        if self.text[self.position..].starts_with(literal) {
            self.position += literal.len();
            Ok(())
        } else {
            Err(self.error())
        }
    }

    fn parse_hex_quad(&mut self) -> Result<u16, String> {
        if self.position + 4 > self.bytes.len() {
            return Err(self.error());
        }
        let digits = std::str::from_utf8(&self.bytes[self.position..self.position + 4])
            .map_err(|_| self.error())?;
        let value = u16::from_str_radix(digits, 16).map_err(|_| self.error())?;
        self.position += 4;
        Ok(value)
    }

    fn parse_string(&mut self) -> Result<String, String> {
        if self.bytes.get(self.position) != Some(&b'"') {
            return Err(self.error());
        }
        self.position += 1;
        let mut output = String::new();
        loop {
            if self.position >= self.bytes.len() {
                return Err(self.error());
            }
            let byte = self.bytes[self.position];
            match byte {
                b'"' => {
                    self.position += 1;
                    return Ok(output);
                }
                b'\\' => {
                    self.position += 1;
                    let escaped = *self.bytes.get(self.position).ok_or_else(|| self.error())?;
                    self.position += 1;
                    match escaped {
                        b'"' => output.push('"'),
                        b'\\' => output.push('\\'),
                        b'/' => output.push('/'),
                        b'b' => output.push('\u{0008}'),
                        b'f' => output.push('\u{000c}'),
                        b'n' => output.push('\n'),
                        b'r' => output.push('\r'),
                        b't' => output.push('\t'),
                        b'u' => {
                            let first = self.parse_hex_quad()?;
                            if (0xD800..=0xDBFF).contains(&first) {
                                if self.bytes.get(self.position) != Some(&b'\\')
                                    || self.bytes.get(self.position + 1) != Some(&b'u')
                                {
                                    return Err(self.error());
                                }
                                self.position += 2;
                                let second = self.parse_hex_quad()?;
                                if !(0xDC00..=0xDFFF).contains(&second) {
                                    return Err(self.error());
                                }
                                let code = 0x10000
                                    + ((u32::from(first) - 0xD800) << 10)
                                    + (u32::from(second) - 0xDC00);
                                output.push(char::from_u32(code).ok_or_else(|| self.error())?);
                            } else if (0xDC00..=0xDFFF).contains(&first) {
                                return Err(self.error());
                            } else {
                                output.push(
                                    char::from_u32(u32::from(first)).ok_or_else(|| self.error())?,
                                );
                            }
                        }
                        _ => return Err(self.error()),
                    }
                }
                0..=0x1f => return Err(self.error()),
                _ => {
                    let character = self.text[self.position..]
                        .chars()
                        .next()
                        .ok_or_else(|| self.error())?;
                    output.push(character);
                    self.position += character.len_utf8();
                }
            }
        }
    }

    fn parse_integer(&mut self) -> Result<i64, String> {
        let start = self.position;
        if self.bytes.get(self.position) == Some(&b'-') {
            self.position += 1;
        }
        match self.bytes.get(self.position) {
            Some(b'0') => {
                self.position += 1;
                if matches!(self.bytes.get(self.position), Some(b'0'..=b'9')) {
                    return Err(self.error());
                }
            }
            Some(b'1'..=b'9') => {
                while self.position < self.bytes.len() && self.bytes[self.position].is_ascii_digit()
                {
                    self.position += 1;
                }
            }
            _ => return Err(self.error()),
        }
        if matches!(self.bytes.get(self.position), Some(b'.' | b'e' | b'E')) {
            return Err(self.error());
        }
        let number = self.text[start..self.position]
            .parse::<i64>()
            .map_err(|_| self.error())?;
        if !(-9_007_199_254_740_991..=9_007_199_254_740_991).contains(&number) {
            return Err(self.error());
        }
        Ok(number)
    }

    fn parse_array(&mut self) -> Result<OrderedJson, String> {
        self.position += 1;
        self.skip_whitespace();
        let mut items = Vec::new();
        if self.bytes.get(self.position) == Some(&b']') {
            self.position += 1;
            return Ok(OrderedJson::Array(items));
        }
        loop {
            self.skip_whitespace();
            items.push(self.parse_value()?);
            self.skip_whitespace();
            match self.bytes.get(self.position) {
                Some(b',') => {
                    self.position += 1;
                }
                Some(b']') => {
                    self.position += 1;
                    return Ok(OrderedJson::Array(items));
                }
                _ => return Err(self.error()),
            }
        }
    }

    fn parse_object(&mut self) -> Result<OrderedJson, String> {
        self.position += 1;
        self.skip_whitespace();
        let mut entries: Vec<(String, OrderedJson)> = Vec::new();
        if self.bytes.get(self.position) == Some(&b'}') {
            self.position += 1;
            return Ok(OrderedJson::Object(entries));
        }
        loop {
            self.skip_whitespace();
            let key = self.parse_string()?;
            if entries.iter().any(|(existing, _)| existing == &key) {
                return Err(self.error());
            }
            self.skip_whitespace();
            if self.bytes.get(self.position) != Some(&b':') {
                return Err(self.error());
            }
            self.position += 1;
            self.skip_whitespace();
            let value = self.parse_value()?;
            entries.push((key, value));
            self.skip_whitespace();
            match self.bytes.get(self.position) {
                Some(b',') => {
                    self.position += 1;
                }
                Some(b'}') => {
                    self.position += 1;
                    return Ok(OrderedJson::Object(entries));
                }
                _ => return Err(self.error()),
            }
        }
    }

    fn parse_value(&mut self) -> Result<OrderedJson, String> {
        self.skip_whitespace();
        match self.bytes.get(self.position) {
            Some(b'n') => {
                self.take_literal("null")?;
                Ok(OrderedJson::Null)
            }
            Some(b't') => {
                self.take_literal("true")?;
                Ok(OrderedJson::Bool(true))
            }
            Some(b'f') => {
                self.take_literal("false")?;
                Ok(OrderedJson::Bool(false))
            }
            Some(b'"') => Ok(OrderedJson::String(self.parse_string()?)),
            Some(b'[') => self.parse_array(),
            Some(b'{') => self.parse_object(),
            Some(b'-' | b'0'..=b'9') => Ok(OrderedJson::Number(self.parse_integer()?)),
            _ => Err(self.error()),
        }
    }
}

pub fn parse_ordered_json(text: &str, relative: &str) -> Result<OrderedJson, String> {
    let mut parser = Parser {
        text,
        bytes: text.as_bytes(),
        position: 0,
    };
    parser.skip_whitespace();
    let value = parser
        .parse_value()
        .map_err(|_| format!("rust provider contract invalid JSON {relative}"))?;
    parser.skip_whitespace();
    if parser.position != parser.bytes.len() {
        return Err(format!("rust provider contract invalid JSON {relative}"));
    }
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::{parse_ordered_json, OrderedJson};

    #[test]
    fn strict_integer_grammar_matches_shared_json_rules() {
        assert!(parse_ordered_json("01", "leading-zero").is_err());
        assert!(parse_ordered_json("-01", "negative-leading-zero").is_err());
        assert!(parse_ordered_json("00", "double-zero").is_err());
        assert!(parse_ordered_json("1.5", "float").is_err());
        assert!(parse_ordered_json("-0", "negative-zero").is_ok());
        assert_eq!(
            parse_ordered_json("-0", "negative-zero").unwrap(),
            OrderedJson::Number(0)
        );
        assert_eq!(
            parse_ordered_json("9007199254740991", "safe-max").unwrap(),
            OrderedJson::Number(9_007_199_254_740_991)
        );
        assert!(parse_ordered_json("9007199254740992", "unsafe-max").is_err());
    }
}
