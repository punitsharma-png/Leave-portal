import { Global, Module } from '@nestjs/common';
import { BalanceLedgerService } from './balance-ledger.service';

@Global()
@Module({
  providers: [BalanceLedgerService],
  exports: [BalanceLedgerService],
})
export class BalancesModule {}
