import { Controller, DynamicModule, Get, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuthController, AuthGuard, AuthService, Public } from './auth/auth';
import { BuildsController, BuildsService } from './builds/builds';
import { BuildEngine } from './builds/engine';
import { GitHubActionsEngine } from './builds/github-actions.engine';
import { AppConfig, CONFIG } from './config';
import { Db } from './db.service';
import { ArabicErrors } from './http';
import { ProjectsController, ProjectsService, SharedController } from './projects/projects';
import { LiveController, LiveService } from './projects/live';
import { SiteFilesController, SiteFilesService } from './projects/site-files';
import { SiteChecker } from './site/site-checker';

@Controller('api/health')
class HealthController {
  @Public()
  @Get()
  health() {
    return { ok: true };
  }
}

@Module({})
export class AppModule {
  static with(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 300 }])],
      controllers: [HealthController, AuthController, ProjectsController, SharedController, SiteFilesController, LiveController, BuildsController],
      providers: [
        { provide: CONFIG, useValue: config },
        { provide: BuildEngine, useClass: GitHubActionsEngine },
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_FILTER, useClass: ArabicErrors },
        Db, AuthService, SiteChecker, ProjectsService, BuildsService, SiteFilesService, LiveService,
      ],
    };
  }
}
