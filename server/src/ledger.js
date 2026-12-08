const DECIMAL_PATTERN = /^([+-]?)(\d+)(?:\.(\d{1,4}))?$/;

export function decimalToUnits(value) {
  const match = DECIMAL_PATTERN.exec(String(value).trim());
  if (!match) {
    throw new TypeError("Invalid NUMERIC(19,4) value.");
  }

  const whole = BigInt(match[2]);
  const fraction = BigInt((match[3] || "").padEnd(4, "0") || "0");
  const units = whole * 10000n + fraction;
  return match[1] === "-" ? -units : units;
}

export function unitsToDecimal(units) {
  const value = BigInt(units);
  const sign = value < 0n ? "-" : "";
  const absolute = value < 0n ? -value : value;
  const whole = absolute / 10000n;
  const fraction = String(absolute % 10000n).padStart(4, "0");
  return sign + whole + "." + fraction;
}

export function normalizePositiveAmount(value) {
  let text;
  if (typeof value === "number") {
    const scaled = value * 10000;
    if (!Number.isFinite(value) || !Number.isSafeInteger(scaled)) {
      throw new TypeError("Amount must be an exact NUMERIC(19,4) value.");
    }
    text = value.toFixed(4);
  } else if (typeof value === "string") {
    text = value.trim();
  } else {
    throw new TypeError("Amount must be a decimal string or number.");
  }

  const units = decimalToUnits(text);
  const whole = text.replace(/^[+-]?0*/, "").split(".")[0];
  if (units <= 0n || whole.length > 15) {
    throw new TypeError("Amount must be positive and fit NUMERIC(19,4).");
  }
  return unitsToDecimal(units);
}

export function normalizeLedgerDate(value) {
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) return null;
    return [
      String(value.getFullYear()).padStart(4, "0"),
      String(value.getMonth() + 1).padStart(2, "0"),
      String(value.getDate()).padStart(2, "0")
    ].join("-");
  }

  if (typeof value !== "string") return null;
  const date = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const parsed = new Date(date + "T00:00:00.000Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date
    ? date
    : null;
}

function compareStrings(left, right) {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

function compareEntries(left, right) {
  const leftDate = normalizeLedgerDate(left.transaction_date);
  const rightDate = normalizeLedgerDate(right.transaction_date);
  if (!leftDate || !rightDate) {
    throw new TypeError("Ledger transaction date must be a valid calendar date.");
  }
  const dateDifference = compareStrings(leftDate, rightDate);
  if (dateDifference) return dateDifference;

  const leftCreated = new Date(left.created_at || left.transaction_date).getTime();
  const rightCreated = new Date(right.created_at || right.transaction_date).getTime();
  if (leftCreated !== rightCreated) return leftCreated - rightCreated;

  const idDifference = compareStrings(
    String(left.transaction_id || ""),
    String(right.transaction_id || "")
  );
  if (idDifference) return idDifference;
  return compareStrings(String(left.transaction_type || ""), String(right.transaction_type || ""));
}

export function calculateLedger(entries) {
  let balance = 0n;
  return entries.slice().sort(compareEntries).map(function(entry) {
    const debit = decimalToUnits(entry.debit || "0");
    const credit = decimalToUnits(entry.credit || "0");
    balance += debit - credit;
    const { sort_order, created_at, ...transaction } = entry;
    return {
      ...transaction,
      debit: unitsToDecimal(debit),
      credit: unitsToDecimal(credit),
      running_balance: unitsToDecimal(balance)
    };
  });
}
