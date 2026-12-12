import {
  Controller,
  Get,
  Patch,
  Delete,
  Body,
  Param,
  UseGuards,
  Request,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { UsersService } from './users.service';
import { UpdateUserDto } from './dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { UserRole } from '@prisma/client';

@Controller('users')
@UseGuards(JwtAuthGuard, RolesGuard)
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  /**
   * GET /users/registration-staff
   * The Registration Staff Manager's user list: Registration Staff and
   * Registration Staff Managers of their own hospital (taken from the sign-in,
   * never from the request). Declared before ':id' so it is not read as an id.
   */
  @Get('registration-staff')
  @Roles(UserRole.REGISTRATION_STAFF_MANAGER)
  async findRegistrationStaff(@Request() req: any) {
    return this.usersService.findRegistrationStaff(req.user.id);
  }

  /**
   * GET /users/:id
   * Get single user by ID
   */
  @Get(':id')
  @Roles(UserRole.SUPER_ADMIN, UserRole.HOSPITAL_ADMIN)
  async findOne(@Param('id') id: string, @Request() req: any) {
    return this.usersService.findOne(id, req.user.id);
  }

  /**
   * PATCH /users/:id
   * Update user information. A Registration Staff Manager may only change the
   * department of Registration Staff in their own hospital — enforced in the
   * service.
   */
  @Patch(':id')
  @Roles(UserRole.SUPER_ADMIN, UserRole.HOSPITAL_ADMIN, UserRole.REGISTRATION_STAFF_MANAGER)
  async update(
    @Param('id') id: string,
    @Body() updateUserDto: UpdateUserDto,
    @Request() req: any,
  ) {
    return this.usersService.update(id, updateUserDto, req.user.id);
  }

  /**
   * DELETE /users/:id
   * Soft delete user (set status to INACTIVE)
   */
  @Delete(':id')
  @Roles(UserRole.SUPER_ADMIN, UserRole.HOSPITAL_ADMIN)
  @HttpCode(HttpStatus.OK)
  async remove(@Param('id') id: string, @Request() req: any) {
    return this.usersService.remove(id, req.user.id);
  }

  /**
   * DELETE /users/:id/permanent
   * Erase a user for good — Super Admin only. Refused while the user has
   * patients, receipts, lab orders or other records attached.
   */
  @Delete(':id/permanent')
  @Roles(UserRole.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  async removePermanently(@Param('id') id: string, @Request() req: any) {
    return this.usersService.removePermanently(id, req.user.id);
  }
}
