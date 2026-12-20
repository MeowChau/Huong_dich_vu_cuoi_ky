export const TEST_ACCOUNT_EMAIL_PATTERN =
  '^(pk|ui|ws|smoke|register)-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}@example[.]test$';

export const isTestAccount = email => new RegExp(TEST_ACCOUNT_EMAIL_PATTERN).test(email);
