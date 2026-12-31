import { Signer } from "@aws-sdk/rds-signer";
import awsSslProfiles from "aws-ssl-profiles";

export type RdsTarget = { host: string; port: number; user: string; region: string };

export type RdsTokenSource = (target: RdsTarget) => Promise<string>;

export const rdsCertificateAuthorities: readonly string[] = awsSslProfiles.ca;

export class RdsRegionMissing extends Error {
  constructor() {
    super("RDS IAM authentication needs AWS_REGION or AWS_DEFAULT_REGION to sign the token");
  }
}

export function rdsRegion(env: NodeJS.ProcessEnv = process.env): string {
  const region = env.AWS_REGION?.trim() || env.AWS_DEFAULT_REGION?.trim();
  if (!region) throw new RdsRegionMissing();
  return region;
}

const signers = new Map<string, Signer>();

export const rdsAuthToken: RdsTokenSource = ({ host, port, user, region }) => {
  const key = `${region}/${host}:${port}/${user}`;
  let signer = signers.get(key);
  if (!signer) {
    signer = new Signer({ hostname: host, port, username: user, region });
    signers.set(key, signer);
  }
  return signer.getAuthToken();
};
