import { Global, Module } from '@nestjs/common';
import { BalancesController } from './balances.controller';
import { BalanceLedgerService } from './balance-ledger.service';

@Global()
@Module({
  controllers: [BalancesController],
  providers: [BalanceLedgerService],
  exports: [BalanceLedgerService],
})
export class BalancesModule {}
